import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';
import { PurchaseOrder } from './entities/purchase-order.entity';
import { PurchaseOrderItem } from './entities/purchase-order-item.entity';
import {
  CreatePurchaseOrderDto,
  QueryPurchaseOrderDto,
  ReceivePurchaseOrderDto,
  ReturnPurchaseOrderDto,
} from './dto/purchase.dto';
import { InventoryService } from '../inventory/inventory.service';
import { FinanceService } from '../finance/finance.service';
import { ProductSku } from '../product-catalog/entities/product-sku.entity';
import { PurchaseReturn } from './entities/purchase-return.entity';
import { PurchaseReturnItem } from './entities/purchase-return-item.entity';

/**
 * 采购单（ERP 阶段四）。
 *
 * 状态机：draft → ordered → received（可分批）→ cancelled。
 * 入库规则：
 * - 同一明细行累计 receivedQty 不能超过 quantity（防超收）；
 * - 一张单只能「入库」一次全部行；分批到货走 receive(items) 指定行与数量；
 * - 重复入库会被拦（receivedQty 已满时再收直接拒绝）—— 这是库存数据不被重复抬高的关键。
 *
 * 入库与库存写入同一事务：明细行了 receivedQty 而库存没加，或反过来，都不允许出现。
 */
@Injectable()
export class PurchaseOrderService {
  constructor(
    @InjectRepository(PurchaseOrder)
    private readonly orderRepo: Repository<PurchaseOrder>,
    @InjectRepository(PurchaseOrderItem)
    private readonly itemRepo: Repository<PurchaseOrderItem>,
    private readonly inventoryService: InventoryService,
    private readonly dataSource: DataSource,
    private readonly financeService?: FinanceService,
  ) {}

  async list(query: QueryPurchaseOrderDto) {
    const page = Math.max(Number(query.page) || 1, 1);
    const pageSize = Math.min(Math.max(Number(query.pageSize) || 10, 1), 100);
    const qb = this.orderRepo.createQueryBuilder('po');
    if (query.status) qb.andWhere('po.status = :status', { status: query.status });
    if (query.supplierId) qb.andWhere('po.supplierId = :sid', { sid: query.supplierId });
    if (query.keyword) qb.andWhere('po.poNo LIKE :kw', { kw: `%${query.keyword}%` });
    const [list, total] = await qb
      .orderBy('po.id', 'DESC')
      .skip((page - 1) * pageSize)
      .take(pageSize)
      .getManyAndCount();
    return { list, total };
  }

  async get(id: number) {
    const po = await this.orderRepo.findOne({ where: { id } });
    if (!po) throw new NotFoundException('采购单不存在');
    const items = await this.itemRepo.find({ where: { poId: id } });
    return { ...po, items };
  }

  async create(dto: CreatePurchaseOrderDto, createdBy = '') {
    const totalAmount = dto.items.reduce(
      (sum, item) => sum + Number(item.quantity) * Number(item.unitCost),
      0,
    );
    const taxRate = this.normalizeTaxRate(dto.taxRate ?? 0);
    return this.dataSource.transaction(async (manager) => {
      const orderRepo = manager.getRepository(PurchaseOrder);
      const itemRepo = manager.getRepository(PurchaseOrderItem);
      const duplicate = await orderRepo.findOne({ where: { poNo: dto.poNo.trim() } });
      if (duplicate) throw new BadRequestException('采购单号已存在');
      const po = await orderRepo.save(
        orderRepo.create({
          poNo: dto.poNo.trim(),
          supplierId: dto.supplierId ?? null,
          status: 'draft',
          totalAmount: Math.round(totalAmount * 100) / 100,
          warehouse: dto.warehouse?.trim() || 'default',
          taxRate,
          remark: dto.remark?.trim() || '',
          createdBy,
        }),
      );
      for (const item of dto.items) {
        await itemRepo.save(
          itemRepo.create({
            poId: po.id,
            skuCode: item.skuCode.trim(),
            productName: item.productName?.trim() || '',
            quantity: Number(item.quantity),
            unitCost: Math.round(Number(item.unitCost) * 100) / 100,
            receivedQty: 0,
          }),
        );
      }
      return po;
    });
  }

  /** 标记为已下单（只有 draft 可以） */
  async markOrdered(id: number) {
    const po = await this.get(id);
    if (po.status !== 'draft') {
      throw new BadRequestException(`只有草稿状态的采购单可以下单（当前 ${po.status}）`);
    }
    await this.orderRepo.update(id, { status: 'ordered', orderedAt: new Date() });
    const ordered = await this.get(id);
    // 应付记账（幂等：同一采购单号只记一次）
    // 失败写入 financeError 让列表页可见；下单本身不因记账失败而回滚。
    try {
      await this.financeService?.recordPurchasePayable(ordered);
      if (ordered.financeError) {
        await this.orderRepo.update(id, { financeError: '' });
        ordered.financeError = '';
      }
    } catch (error) {
      const message = (error instanceof Error ? error.message : String(error)).slice(0, 500);
      await this.orderRepo.update(id, { financeError: message }).catch(() => undefined);
      ordered.financeError = message;
    }
    // 下单即记入在途（入库时由 inbound 扣减）
    try {
      await this.addInTransitForOrder(ordered);
    } catch {
      // 在途记录失败不影响下单；库存页可人工调整
    }
    return ordered;
  }

  /**
   * 采购入库。
   *
   * 不传 items → 把全部未入库的明细按剩余数量入库（一次性收货）；
   * 传 items → 只入指定行指定数量（分批到货）。
   * 每行累加 receivedQty，不允许超过 quantity。
   * 全部明细收满后采购单状态置 received 并写 receivedAt。
   */
  async receive(id: number, dto: ReceivePurchaseOrderDto = {}) {
    const po = await this.get(id);
    if (po.status === 'draft') {
      throw new BadRequestException('草稿状态的采购单不能入库，请先下单');
    }
    if (po.status === 'cancelled') {
      throw new BadRequestException('已取消的采购单不能入库');
    }
    const warehouse = dto.warehouse?.trim() || po.warehouse || 'default';

    return this.dataSource.transaction(async (manager) => {
      const itemRepo = manager.getRepository(PurchaseOrderItem);
      const orderRepo = manager.getRepository(PurchaseOrder);

      const items = await itemRepo.find({ where: { poId: id } });
      if (!items.length) throw new BadRequestException('采购单没有明细，无法入库');

      // 要收哪些行、各收多少
      const plan: Array<{ item: PurchaseOrderItem; quantity: number }> = [];
      if (dto.items?.length) {
        for (const req of dto.items) {
          const item = items.find((row) => row.id === req.itemId);
          if (!item) throw new BadRequestException(`明细行 ${req.itemId} 不属于该采购单`);
          const remaining = Number(item.quantity) - Number(item.receivedQty);
          if (req.quantity > remaining) {
            throw new BadRequestException(
              `明细行 ${item.skuCode} 剩余可入库 ${remaining}，请求入库 ${req.quantity}`,
            );
          }
          plan.push({ item, quantity: req.quantity });
        }
      } else {
        for (const item of items) {
          const remaining = Number(item.quantity) - Number(item.receivedQty);
          if (remaining > 0) plan.push({ item, quantity: remaining });
        }
      }
      if (!plan.length) throw new BadRequestException('没有可入库的数量（明细已全部入库）');

      for (const { item, quantity } of plan) {
        // 同一事务里写库存：入库存与 receivedQty 要么都成功，要么都失败
        await this.inventoryService.inbound({
          skuCode: item.skuCode,
          warehouse,
          quantity,
          unitCost: Number(item.unitCost) || 0,
          type: 'purchase_in',
          refId: po.poNo,
          note: dto.remark?.trim() || `采购单 ${po.poNo} 入库`,
          operator: 'system',
          manager,
        });
        item.receivedQty = Number(item.receivedQty) + quantity;
        await itemRepo.save(item);

        // 同步 SKU 成本价：采购入库的单价就是当前真实采购成本。
        // 不更新的话 product_skus.costPrice 会长期停留在手填的旧值，
        // 毛利报表（用当前成本算的部分）就会失真。
        // 成本为 0 的行不覆盖（避免把已填的成本冲成 0）。
        const unitCost = Number(item.unitCost) || 0;
        if (unitCost > 0) {
          const skuRepo = manager.getRepository(ProductSku);
          const sku = await skuRepo.findOne({ where: { skuCode: item.skuCode } });
          if (sku && Number(sku.costPrice) !== unitCost) {
            sku.costPrice = unitCost;
            await skuRepo.save(sku);
          }
        }
      }

      // 是否全部收满
      const refreshed = await itemRepo.find({ where: { poId: id } });
      const fullyReceived = refreshed.every(
        (item) => Number(item.receivedQty) >= Number(item.quantity),
      );
      if (fullyReceived) {
        await orderRepo.update(id, { status: 'received', receivedAt: new Date() });
      }

      /**
       * 必须在事务内读回：事务外的 repository 走另一条连接，
       * MySQL REPEATABLE READ 下读到的还是提交前的旧快照（接口会返回
       * receivedQty=0 这种假数据，实际库里已经写了）。用事务内的 manager 读。
       */
      const freshOrder = await orderRepo.findOne({ where: { id } });
      const freshItems = await itemRepo.find({ where: { poId: id } });
      return { ...(freshOrder ?? po), items: freshItems };
    });
  }

  /**
   * 重试应付记账（此前失败的补记）。
   * 记账幂等，重试安全：成功清空 financeError，失败更新原因并抛错。
   */
  async retryFinance(id: number) {
    const po = await this.get(id);
    try {
      await this.financeService?.recordPurchasePayable(po);
      if (po.financeError) {
        await this.orderRepo.update(id, { financeError: '' });
      }
      return { ...po, financeError: '' };
    } catch (error) {
      const message = (error instanceof Error ? error.message : String(error)).slice(0, 500);
      await this.orderRepo.update(id, { financeError: message }).catch(() => undefined);
      throw new BadRequestException(`应付记账重试失败：${message}`);
    }
  }

  /**
   * 设置采购单税率（方向二：财税轻量）。金额是含税金额，税率只用于报表/导出拆分。
   */
  async setTaxRate(id: number, taxRate: number) {
    const po = await this.get(id);
    const rate = this.normalizeTaxRate(taxRate, true);
    await this.orderRepo.update(id, { taxRate: rate });
    return { ...po, taxRate: rate };
  }

  /** 校验并规范税率（百分比 0–100）；用于保存或创建时 */
  private normalizeTaxRate(value: unknown, strict = false): number {
    const rate = Number(value);
    if (!Number.isFinite(rate) || rate < 0 || rate > 100) {
      if (strict) throw new BadRequestException('税率必须在 0 到 100 之间');
      return Math.min(Math.max(Number.isFinite(rate) ? rate : 0, 0), 100);
    }
    return Math.round(rate * 100) / 100;
  }

  /**
   * 采购退货（方向二，第 2 项）。
   *
   * 只能退「已入库且未退过」的数量（receivedQty − returnedQty）。
   * 一次退货生成一张退货单（code 唯一）+ 明细：
   * - 库存：outbound 写 purchase_return 流水（同事务）
   * - 明细：purchase_order_items.returnedQty 累加
   * - 财务：负数 payable 流水冲减应付（refId = `<poNo>:return:<code>`）
   *
   * 退货只减少在库，不改移动加权平均成本（加权平均法下出库按当前均价结转）。
   */
  async returnItems(id: number, dto: ReturnPurchaseOrderDto, createdBy = '') {
    const po = await this.get(id);
    if (po.status === 'draft') {
      throw new BadRequestException('草稿状态的采购单不能退货');
    }
    if (po.status === 'cancelled') {
      throw new BadRequestException('已取消的采购单不能退货');
    }
    if (!dto.items?.length) throw new BadRequestException('请至少选择一行退货明细');
    const warehouse = po.warehouse || 'default';

    const created = await this.dataSource.transaction(async (manager) => {
      const itemRepo = manager.getRepository(PurchaseOrderItem);
      const retRepo = manager.getRepository(PurchaseReturn);
      const retItemRepo = manager.getRepository(PurchaseReturnItem);

      const items = await itemRepo.find({ where: { poId: id } });
      const plan: Array<{ item: PurchaseOrderItem; quantity: number }> = [];
      for (const req of dto.items) {
        const item = items.find((row) => row.id === req.itemId);
        if (!item) throw new BadRequestException(`明细行 ${req.itemId} 不属于该采购单`);
        const quantity = Number(req.quantity);
        if (!Number.isInteger(quantity) || quantity <= 0) {
          throw new BadRequestException('退货数量必须是正整数');
        }
        const returnable = Number(item.receivedQty) - Number(item.returnedQty || 0);
        if (quantity > returnable) {
          throw new BadRequestException(
            `明细行 ${item.skuCode} 可退 ${returnable}，请求退 ${quantity}`,
          );
        }
        plan.push({ item, quantity });
      }
      if (!plan.length) throw new BadRequestException('没有可退货的数量');

      const code = await this.generateReturnCode(retRepo);
      const totalAmount = plan.reduce(
        (sum, { item, quantity }) => sum + Number(item.unitCost) * quantity,
        0,
      );
      const header = await retRepo.save(
        retRepo.create({
          code,
          poId: id,
          poNo: po.poNo,
          warehouse,
          totalQty: plan.reduce((s, p) => s + p.quantity, 0),
          totalAmount: Math.round(totalAmount * 100) / 100,
          remark: dto.remark?.trim() || '',
          createdBy,
        }),
      );

      for (const { item, quantity } of plan) {
        await this.inventoryService.outbound({
          skuCode: item.skuCode,
          warehouse,
          quantity,
          type: 'purchase_return',
          refId: code,
          note: `采购单 ${po.poNo} 退货`,
          operator: createdBy || 'system',
          manager,
        });
        item.returnedQty = Number(item.returnedQty || 0) + quantity;
        await itemRepo.save(item);
        await retItemRepo.save(
          retItemRepo.create({
            returnId: header.id,
            poItemId: item.id,
            skuCode: item.skuCode,
            quantity,
            unitCost: Number(item.unitCost),
            amount: Math.round(Number(item.unitCost) * quantity * 100) / 100,
          }),
        );
      }

      const freshHeader = await retRepo.findOne({ where: { id: header.id } });
      const freshItems = await retItemRepo.find({ where: { returnId: header.id } });
      return { ...(freshHeader ?? header), items: freshItems };
    });

    // 应付冲减：失败写 financeError 让列表可见，退货本身已完成
    try {
      await this.financeService?.recordPurchaseReturn(po.poNo, created.code, created.totalAmount);
      if (po.financeError) {
        await this.orderRepo.update(id, { financeError: '' }).catch(() => undefined);
      }
    } catch (error) {
      const message = (error instanceof Error ? error.message : String(error)).slice(0, 500);
      await this.orderRepo.update(id, { financeError: message }).catch(() => undefined);
    }

    return created;
  }

  /** 退货单号：精确到毫秒 + 冲突重试（同一秒连退两张不撞号） */
  private async generateReturnCode(retRepo: Repository<PurchaseReturn>): Promise<string> {
    const now = new Date();
    const pad = (v: number) => String(v).padStart(2, '0');
    const base =
      `PR-${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}` +
      `-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}${String(now.getMilliseconds()).padStart(3, '0')}`;
    let code = base;
    for (let i = 0; i < 5; i += 1) {
      const exists = await retRepo.findOne({ where: { code } });
      if (!exists) return code;
      code = `${base}-${Math.random().toString(36).slice(2, 6)}`;
    }
    return `${base}-${Date.now()}`;
  }

  async cancel(id: number) {
    const po = await this.get(id);
    if (po.status === 'received') {
      throw new BadRequestException('已入库的采购单不能取消');
    }
    const previousStatus = po.status;
    await this.orderRepo.update(id, { status: 'cancelled' });
    const cancelled = await this.get(id);
    // 已下单的单取消要冲回应付；草稿从未记过应付，无需处理
    if (previousStatus === 'ordered') {
      try {
        await this.financeService?.recordPurchasePayable(cancelled);
      } catch (error) {
        const message = (error instanceof Error ? error.message : String(error)).slice(0, 500);
        await this.orderRepo.update(id, { financeError: message }).catch(() => undefined);
      }
      // 已下单的单取消还要把「在途」减回来（下单时加过）
      try {
        await this.releaseInTransitForOrder(cancelled);
      } catch {
        // 在途冲回失败不阻断取消
      }
    }
    return cancelled;
  }

  /**
   * 下单时把明细数量记入在途（inTransit += qty）。
   * 在途 = 已采购未到货，入库时才从在途转到在库。
   */
  private async addInTransitForOrder(po: { poNo: string; warehouse: string; items: PurchaseOrderItem[] }) {
    for (const item of po.items) {
      const quantity = Number(item.quantity) || 0;
      if (quantity <= 0) continue;
      await this.inventoryService.addInTransit({
        skuCode: item.skuCode,
        warehouse: po.warehouse || 'default',
        quantity,
        refId: po.poNo,
      });
    }
  }

  /** 取消已下单的采购单：把先前记入的在途数量减回来 */
  private async releaseInTransitForOrder(po: { poNo: string; warehouse: string; items: PurchaseOrderItem[] }) {
    for (const item of po.items) {
      const remaining = Number(item.quantity) - Number(item.receivedQty);
      if (remaining <= 0) continue;
      await this.inventoryService.reduceInTransit({
        skuCode: item.skuCode,
        warehouse: po.warehouse || 'default',
        quantity: remaining,
        refId: po.poNo,
      });
    }
  }
}
