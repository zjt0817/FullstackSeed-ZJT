import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { SalesOrder } from './entities/sales-order.entity';
import { SalesOrderItem } from './entities/sales-order-item.entity';
import { SalesReturn } from './entities/sales-return.entity';
import { SalesReturnItem } from './entities/sales-return-item.entity';
import { ProductSku } from '../product-catalog/entities/product-sku.entity';
import { Shop } from '../channels/shops/entities/shop.entity';
import { ShopsService } from '../channels/shops/shops.service';
import { TemuClientService } from '../channels/temu/temu-client.service';
import { TEMU_METHODS } from '../channels/temu/temu-endpoints';
import { InventoryService } from '../inventory/inventory.service';
import { SkuInventory } from '../inventory/entities/sku-inventory.entity';
import { FinanceService } from '../finance/finance.service';

/**
 * 订单接入（ERP 阶段二）+ 库存联动（阶段三）。
 *
 * 四件事：
 * 1. **幂等**：`(platform, platformOrderId)` 唯一约束 + 逐单 upsert，
 *    同步接口重复调用不会产生重复订单；已存在的订单只更新状态与金额，
 *    绝不再次插入明细。
 * 2. **成本冻结**：下单时把 SKU 当前采购价写进 `costPriceSnapshot`，
 *    后面改采购价不会让历史毛利变脸。
 * 3. **可失败重试**：单条订单解析失败只跳过这一条并记录原因，不影响整批。
 * 4. **库存联动**：新订单锁定库存（reserved），发货扣减在库并释放锁定，
 *    取消释放锁定。三件事各用 `inventoryReserved` / `inventoryShipped` 标记，
 *    同一订单的库存动作只发生一次 —— 否则重复同步会把库存扣穿。
 */
@Injectable()
export class OrderService {
  private readonly logger = new Logger(OrderService.name);

  constructor(
    @InjectRepository(SalesOrder)
    private readonly orderRepository: Repository<SalesOrder>,
    @InjectRepository(SalesOrderItem)
    private readonly itemRepository: Repository<SalesOrderItem>,
    @InjectRepository(ProductSku)
    private readonly skuRepository: Repository<ProductSku>,
    @InjectRepository(Shop)
    private readonly shopRepository: Repository<Shop>,
    private readonly shopsService: ShopsService,
    private readonly temu: TemuClientService,
    private readonly inventoryService: InventoryService,
    private readonly financeService: FinanceService,
  ) {}

  /**
   * 从 Temu 拉取订单并落库。
   *
   * 用平台订单号做幂等键；`pageSize` 控制在 20（平台上限），
   * 翻页直到 totalItemNum 覆盖完或页内为空。
   * 单个订单解析失败不影响其他订单 —— 返回 skipped 列表供排查。
   */
  async syncOrders(options: {
    shopId?: number;
    maxPages?: number;
    pageSize?: number;
  } = {}) {
    const shops = options.shopId
      ? await this.shopRepository.find({ where: { id: options.shopId } })
      : await this.shopRepository.find({ where: { isEnabled: true } });
    if (!shops.length) {
      throw new BadRequestException('没有可同步的店铺（请先在店铺页配置并授权）');
    }

    const maxPages = Math.min(Math.max(Number(options.maxPages) || 3, 1), 20);
    const pageSize = Math.min(Math.max(Number(options.pageSize) || 20, 1), 50);

    const result = {
      scanned: 0,
      created: 0,
      updated: 0,
      skipped: [] as Array<{ platformOrderId: string; reason: string }>,
    };

    for (const shop of shops) {
      const credentials = this.shopsService.resolveCallCredentials(shop);
      for (let pageNo = 1; pageNo <= maxPages; pageNo += 1) {
        let response: Awaited<ReturnType<TemuClientService['call']>>;
        try {
          response = await this.temu.call(credentials, TEMU_METHODS.orderList, {
            pageNumber: pageNo,
            pageSize,
          });
        } catch (error) {
          // 整页请求失败：记录后跳过该店铺，避免拖垮其他店铺
          result.skipped.push({
            platformOrderId: `shop:${shop.id}:page:${pageNo}`,
            reason: error instanceof Error ? error.message : String(error),
          });
          break;
        }

        const items = this.extractPageItems(response);
        if (!items.length) break;

        for (const raw of items) {
          result.scanned += 1;
          const platformOrderId = String((raw as Record<string, unknown>).parentOrderSn ?? '');
          if (!platformOrderId) {
            result.skipped.push({ platformOrderId: '(missing)', reason: '订单号缺失' });
            continue;
          }
          try {
            const outcome = await this.upsertOrder(shop.id, raw);
            if (outcome === 'created') result.created += 1;
            else result.updated += 1;
          } catch (error) {
            result.skipped.push({
              platformOrderId,
              reason: error instanceof Error ? error.message : String(error),
            });
          }
        }

        const total = Number(
          ((response?.result as Record<string, unknown> | undefined)?.totalItemNum as number) ?? 0,
        );
        if (total > 0 && pageNo * pageSize >= total) break;
      }
    }

    return result;
  }

  /** 把一页响应里的订单数组拆出来；兼容不同字段名 */
  private extractPageItems(response: unknown): Array<Record<string, unknown>> {
    const root = (response as Record<string, unknown>)?.result as
      | Record<string, unknown>
      | undefined;
    const raw = root?.pageItems ?? root?.list ?? root?.orderList ?? [];
    return Array.isArray(raw) ? (raw as Array<Record<string, unknown>>) : [];
  }

  /**
   * 单笔 upsert。
   *
   * 用事务包住「查已有 + 建单 + 建明细」：两个同步任务并发跑到同一单时，
   * 唯一键会拦下第二次插入，不会出现半截数据。
   */
  private async upsertOrder(
    shopId: number,
    raw: Record<string, unknown>,
  ): Promise<'created' | 'updated'> {
    const platformOrderId = String(raw.parentOrderSn ?? '');
    const status = this.mapStatus(String(raw.parentOrderStatus ?? ''));
    const rawItems = Array.isArray(raw.itemList)
      ? (raw.itemList as Array<Record<string, unknown>>)
      : [];
    const totalAmount = rawItems.reduce((sum, item) => {
      const qty = Number(item.quantity ?? 1) || 1;
      const price = Number(item.goodsPrice ?? 0) || 0;
      // 平台金额单位是分（goodsPrice 1299 = ¥12.99）
      return sum + (price * qty) / 100;
    }, 0);
    const createdRaw = Number(raw.createTime ?? 0);
    const orderedAt = createdRaw > 0 ? new Date(createdRaw * 1000) : new Date();

    const outcome = await this.orderRepository.manager.transaction(async (manager) => {
      const orderRepo = manager.getRepository(SalesOrder);
      const itemRepo = manager.getRepository(SalesOrderItem);

      const existing = await orderRepo.findOne({ where: { platformOrderId } });
      if (existing) {
        // 已存在：只刷新状态与金额，不重建明细
        await orderRepo.update(existing.id, {
          status,
          totalAmount: Math.round(totalAmount * 100) / 100,
          updatedAt: new Date(),
        });
        return { kind: 'updated' as const, orderId: existing.id };
      }

      const order = await orderRepo.save(
        orderRepo.create({
          platform: 'temu',
          shopId,
          platformOrderId,
          status,
          buyerName: raw.buyerName ? String(raw.buyerName).slice(0, 160) : null,
          totalAmount: Math.round(totalAmount * 100) / 100,
          currency: 'CNY',
          orderedAt,
        }),
      );

      for (const item of rawItems) {
        const skuId = item.skuId ? String(item.skuId) : '';
        // costPriceSnapshot：优先取库存行的移动加权平均成本（采购入库时重算）；
        // 没有库存行（或均价仍为 0）时回落到 product_skus.costPrice；
        // 两者都没有就是 0（未录成本）。
        let costPriceSnapshot = 0;
        if (skuId) {
          const inv = await manager
            .getRepository(SkuInventory)
            .findOne({ where: { skuCode: skuId } })
            .catch(() => null);
          if (inv && Number(inv.avgCost) > 0) {
            costPriceSnapshot = Number(inv.avgCost);
          } else {
            const sku = await manager
              .getRepository(ProductSku)
              .findOne({ where: { skuCode: skuId } })
              .catch(() => null);
            costPriceSnapshot = Number(sku?.costPrice ?? 0) || 0;
          }
        }
        await itemRepo.save(
          itemRepo.create({
            orderId: order.id,
            skuCode: skuId.slice(0, 100),
            productName: String(item.goodsName ?? '').slice(0, 255),
            quantity: Number(item.quantity ?? 1) || 1,
            unitPrice: Math.round((Number(item.goodsPrice ?? 0) || 0) / 100 * 100) / 100,
            costPriceSnapshot,
          }),
        );
      }
      return { kind: 'created' as const, orderId: order.id };
    });

    // 库存联动放在订单事务之外：库存不足不应该把订单回滚掉（订单是平台推来的事实，
    // 不能因为本地没库存就不记这笔账），失败只记日志并留待人工处理。
    await this.syncInventoryForOrder(outcome.orderId, status);

    // 应收记账（幂等：同一订单号只记一次，重复同步只更新金额）
    // 失败写入 financeError 字段让列表页可见，并打日志；订单本身仍然落库成功。
    try {
      const saved = await this.orderRepository.findOne({ where: { id: outcome.orderId } });
      if (saved) {
        await this.financeService.recordOrderReceivable(saved);
        if (saved.financeError) {
          await this.orderRepository.update(outcome.orderId, { financeError: '' });
        }
      }
    } catch (error) {
      const message = (error instanceof Error ? error.message : String(error)).slice(0, 500);
      this.logger.warn(`订单 ${platformOrderId} 应收记账失败：${message}`);
      await this.orderRepository
        .update(outcome.orderId, { financeError: message })
        .catch(() => undefined);
    }
    return outcome.kind;
  }

  /**
   * 按订单当前状态做库存联动，幂等。
   *
   * 用两个标记位保证每步只做一次：
   * - 首次见到订单（任意状态）→ 锁定库存（reserved += qty），置 inventoryReserved；
   * - 状态变为 shipped/completed → 扣在库并释放锁定，置 inventoryShipped；
   * - 状态变为 cancelled → 释放锁定（在库不变）。
   *
   * 库存不足时不抛错（订单仍要落库），只记日志。
   */
  private async syncInventoryForOrder(orderId: number, status: string): Promise<void> {
    const order = await this.orderRepository.findOne({ where: { id: orderId } });
    if (!order) return;
    const items = await this.itemRepository.find({ where: { orderId } });
    if (!items.length) return;

    // 1) 首次锁定：不管当前是什么状态，先把库存锁上（已取消的订单不锁）
    if (!order.inventoryReserved && status !== 'cancelled') {
      let allReserved = true;
      for (const item of items) {
        if (!item.skuCode) continue;
        try {
          await this.inventoryService.reserveForOrder({
            skuCode: item.skuCode,
            quantity: item.quantity,
            refId: order.platformOrderId,
          });
        } catch (error) {
          allReserved = false;
          this.logger.warn(
            `订单 ${order.platformOrderId} 锁定库存失败（SKU ${item.skuCode}）：${
              error instanceof Error ? error.message : String(error)
            }`,
          );
          break;
        }
      }
      // 只有全部锁成功才置标记，否则下次同步还会尝试补锁
      if (allReserved) {
        await this.orderRepository.update(orderId, { inventoryReserved: true });
        order.inventoryReserved = true;
      }
    }

    // 2) 已发货/已完成：扣在库并释放锁定（只做一次）
    if (
      (status === 'shipped' || status === 'completed') &&
      order.inventoryReserved &&
      !order.inventoryShipped
    ) {
      let allShipped = true;
      for (const item of items) {
        if (!item.skuCode) continue;
        try {
          await this.inventoryService.shipForOrder({
            skuCode: item.skuCode,
            quantity: item.quantity,
            refId: order.platformOrderId,
          });
        } catch (error) {
          allShipped = false;
          this.logger.warn(
            `订单 ${order.platformOrderId} 发货扣减库存失败（SKU ${item.skuCode}）：${
              error instanceof Error ? error.message : String(error)
            }`,
          );
        }
      }
      if (allShipped) {
        await this.orderRepository.update(orderId, { inventoryShipped: true });
      }
    }

    // 3) 已取消：释放锁定（在库不变）
    if (status === 'cancelled' && order.inventoryReserved && !order.inventoryShipped) {
      for (const item of items) {
        if (!item.skuCode) continue;
        await this.inventoryService.releaseForOrder({
          skuCode: item.skuCode,
          quantity: item.quantity,
          refId: order.platformOrderId,
        });
      }
      await this.orderRepository.update(orderId, { inventoryReserved: false });
    }
  }

  /** Temu 状态 → 本系统状态 */
  private mapStatus(raw: string): string {
    const upper = raw.toUpperCase();
    if (upper.includes('SHIP') || upper.includes('SENT')) return 'shipped';
    if (upper.includes('CANCEL')) return 'cancelled';
    if (upper.includes('COMPLETE') || upper.includes('DELIVER')) return 'completed';
    if (upper.includes('PAY')) return 'paid';
    return 'pending';
  }

  /** 订单列表（分页 + 状态过滤 + 关键字） */
  async listOrders(query: {
    page?: number;
    pageSize?: number;
    status?: string;
    keyword?: string;
  }) {
    const page = Math.max(Number(query.page) || 1, 1);
    const pageSize = Math.min(Math.max(Number(query.pageSize) || 10, 1), 100);
    const qb = this.orderRepository.createQueryBuilder('order');
    if (query.status) qb.andWhere('order.status = :status', { status: query.status });
    if (query.keyword) {
      qb.andWhere('order.platformOrderId LIKE :kw', { kw: `%${query.keyword}%` });
    }
    const [list, total] = await qb
      .orderBy('order.id', 'DESC')
      .skip((page - 1) * pageSize)
      .take(pageSize)
      .getManyAndCount();
    return { list, total };
  }

  /** 订单详情：含明细，附计算好的毛利（售价×数量 − 成本快照×数量） */
  async getOrder(id: number) {
    const order = await this.orderRepository.findOne({ where: { id } });
    if (!order) throw new NotFoundException('订单不存在');
    const items = await this.itemRepository.find({ where: { orderId: id } });
    const withMargin = items.map((item) => ({
      ...item,
      grossProfit:
        Math.round(
          ((item.unitPrice - item.costPriceSnapshot) * item.quantity) * 100,
        ) / 100,
    }));
    return { ...order, items: withMargin };
  }

  /** 订单汇总（给看板用）：按状态计数与总金额 */
  async summary() {
    const rows = await this.orderRepository
      .createQueryBuilder('order')
      .select('order.status', 'status')
      .addSelect('COUNT(*)', 'count')
      .addSelect('SUM(order.totalAmount)', 'amount')
      .groupBy('order.status')
      .getRawMany();
    return rows.map((row) => ({
      status: row.status,
      count: Number(row.count) || 0,
      amount: Math.round((Number(row.amount) || 0) * 100) / 100,
    }));
  }

  /**
   * 销售退货（方向二，第 3 项）。
   *
   * 只允许 shipped / completed 状态的订单退货（已发货才有货可退）。
   * 可退数量 = quantity − returnedQty（不能超过原始购买数量，多次部分退货不能退超）。
   *
   * 同一事务内：
   * - 生成退货单（SR-...）与明细
   * - inventoryService.inbound（type=order_return）回补在库，成本用原订单的
   *   costPriceSnapshot；写 order_return 流水
   * - 累加 sales_order_items.returnedQty
   * 事务外：FinanceService.recordSalesReturn 写负数 receivable 冲减应收。
   */
  async returnItems(
    id: number,
    dto: { items?: Array<{ itemId: number; quantity: number }>; remark?: string },
    createdBy = '',
  ) {
    const order = await this.orderRepository.findOne({ where: { id } });
    if (!order) throw new NotFoundException('订单不存在');
    if (order.status === 'cancelled') {
      throw new BadRequestException('已取消的订单不能退货');
    }
    if (order.status !== 'shipped' && order.status !== 'completed') {
      throw new BadRequestException('只有已发货或已完成的订单可以退货');
    }
    if (!dto.items?.length) throw new BadRequestException('请至少选择一行退货明细');

    const created = await this.orderRepository.manager.transaction(async (manager) => {
      const itemRepo = manager.getRepository(SalesOrderItem);
      const retRepo = manager.getRepository(SalesReturn);
      const retItemRepo = manager.getRepository(SalesReturnItem);
      const items = await itemRepo.find({ where: { orderId: id } });

      const plan: Array<{ item: SalesOrderItem; quantity: number }> = [];
      for (const req of dto.items!) {
        const item = items.find((row) => row.id === req.itemId);
        if (!item) throw new BadRequestException(`明细行 ${req.itemId} 不属于该订单`);
        const quantity = Number(req.quantity);
        if (!Number.isInteger(quantity) || quantity <= 0) {
          throw new BadRequestException('退货数量必须是正整数');
        }
        const returnable = Number(item.quantity) - Number(item.returnedQty || 0);
        if (quantity > returnable) {
          throw new BadRequestException(
            `明细行 ${item.skuCode} 可退 ${returnable}，请求退 ${quantity}`,
          );
        }
        plan.push({ item, quantity });
      }
      if (!plan.length) throw new BadRequestException('没有可退货的数量');

      const code = await this.generateSalesReturnCode(retRepo);
      const totalAmount = plan.reduce(
        (sum, { item, quantity }) => sum + Number(item.unitPrice) * quantity,
        0,
      );
      const totalCost = plan.reduce(
        (sum, { item, quantity }) => sum + Number(item.costPriceSnapshot) * quantity,
        0,
      );
      const header = await retRepo.save(
        retRepo.create({
          code,
          orderId: id,
          platformOrderId: order.platformOrderId,
          warehouse: 'default',
          totalQty: plan.reduce((s, p) => s + p.quantity, 0),
          totalAmount: Math.round(totalAmount * 100) / 100,
          totalCost: Math.round(totalCost * 100) / 100,
          remark: dto.remark?.trim() || '',
          createdBy,
        }),
      );

      for (const { item, quantity } of plan) {
        await this.inventoryService.inbound({
          skuCode: item.skuCode,
          quantity,
          unitCost: Number(item.costPriceSnapshot) || 0,
          type: 'order_return',
          refId: code,
          note: `订单 ${order.platformOrderId} 退货`,
          operator: createdBy || 'system',
          manager,
        });
        item.returnedQty = Number(item.returnedQty || 0) + quantity;
        await itemRepo.save(item);
        await retItemRepo.save(
          retItemRepo.create({
            returnId: header.id,
            orderItemId: item.id,
            skuCode: item.skuCode,
            quantity,
            unitPrice: Number(item.unitPrice),
            costPriceSnapshot: Number(item.costPriceSnapshot),
            amount: Math.round(Number(item.unitPrice) * quantity * 100) / 100,
          }),
        );
      }

      const freshHeader = await retRepo.findOne({ where: { id: header.id } });
      const freshItems = await retItemRepo.find({ where: { returnId: header.id } });
      return { ...(freshHeader ?? header), items: freshItems };
    });

    // 应收冲减：失败写 financeError，不阻断已完成的退货
    try {
      await this.financeService.recordSalesReturn(order.platformOrderId, created.code, created.totalAmount);
      if (order.financeError) {
        await this.orderRepository.update(id, { financeError: '' }).catch(() => undefined);
      }
    } catch (error) {
      const message = (error instanceof Error ? error.message : String(error)).slice(0, 500);
      await this.orderRepository.update(id, { financeError: message }).catch(() => undefined);
    }

    return created;
  }

  /** 退货单号：精确到毫秒 + 冲突重试 */
  private async generateSalesReturnCode(retRepo: Repository<SalesReturn>): Promise<string> {
    const now = new Date();
    const pad = (v: number) => String(v).padStart(2, '0');
    const base =
      `SR-${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}` +
      `-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}${String(now.getMilliseconds()).padStart(3, '0')}`;
    let code = base;
    for (let i = 0; i < 5; i += 1) {
      const exists = await retRepo.findOne({ where: { code } });
      if (!exists) return code;
      code = `${base}-${Math.random().toString(36).slice(2, 6)}`;
    }
    return `${base}-${Date.now()}`;
  }

  /**
   * 设置订单税率（方向二：财税轻量）。
   * 金额是含税金额，税率只影响报表/导出的价税拆分；0–100 的百分比。
   */
  async setTaxRate(id: number, taxRate: number) {
    const order = await this.orderRepository.findOne({ where: { id } });
    if (!order) throw new NotFoundException('订单不存在');
    const value = Number(taxRate);
    if (!Number.isFinite(value) || value < 0 || value > 100) {
      throw new BadRequestException('税率必须在 0 到 100 之间');
    }
    const rate = Math.round(value * 100) / 100;
    await this.orderRepository.update(id, { taxRate: rate });
    return { ...order, taxRate: rate };
  }

  /**
   * 重试某订单的应收记账。
   *
   * 记账本身幂等，重试安全：成功则清空 financeError；仍失败则更新失败原因。
   */
  async retryFinance(id: number) {
    const order = await this.orderRepository.findOne({ where: { id } });
    if (!order) throw new NotFoundException('订单不存在');
    try {
      await this.financeService.recordOrderReceivable(order);
      if (order.financeError) {
        await this.orderRepository.update(id, { financeError: '' });
      }
      return { ...order, financeError: '' };
    } catch (error) {
      const message = (error instanceof Error ? error.message : String(error)).slice(0, 500);
      await this.orderRepository.update(id, { financeError: message }).catch(() => undefined);
      throw new BadRequestException(`应收记账重试失败：${message}`);
    }
  }
}
