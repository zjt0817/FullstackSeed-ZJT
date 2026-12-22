import { BadRequestException, Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';
import { FinanceEntry } from './entities/finance-entry.entity';
import { SalesOrder } from '../order/entities/sales-order.entity';
import { SalesOrderItem } from '../order/entities/sales-order-item.entity';
import { PurchaseOrder } from '../purchase/entities/purchase-order.entity';
import { PurchaseOrderItem } from '../purchase/entities/purchase-order-item.entity';
import { SkuInventory } from '../inventory/entities/sku-inventory.entity';
import { InventoryMovement } from '../inventory/entities/inventory-movement.entity';
import { ProductSku } from '../product-catalog/entities/product-sku.entity';

/**
 * 财务与报表（ERP 阶段五）。
 *
 * 记账规则：
 * - 销售订单同步时写 `receivable`（应收 = 订单金额），以 (receivable, order, 订单号) 幂等；
 * - 采购单下单时写 `payable`（应付 = 采购单金额），以 (payable, purchase, 采购单号) 幂等；
 * - 手工登记 `actual`（实际收/付款），refId 由服务端生成唯一值。
 *
 * 三张报表：
 * - 毛利报表：订单收入 − 成本（明细 costPriceSnapshot × 数量），按 SKU 聚合；
 * - 对账报表：应收合计 − 实际收款 = 应收余额；应付合计 − 实际付款 = 应付余额；
 * - 库存报表：在库 / 预留 / 在途 / 库存价值（按 SKU 当前采购价）/ 滞销天数。
 *
 * 全部报表只读，不改动业务数据。
 */
@Injectable()
export class FinanceService {
  constructor(
    @InjectRepository(FinanceEntry)
    private readonly entryRepo: Repository<FinanceEntry>,
    @InjectRepository(SalesOrder)
    private readonly orderRepo: Repository<SalesOrder>,
    @InjectRepository(SalesOrderItem)
    private readonly orderItemRepo: Repository<SalesOrderItem>,
    @InjectRepository(PurchaseOrder)
    private readonly purchaseRepo: Repository<PurchaseOrder>,
    @InjectRepository(PurchaseOrderItem)
    private readonly purchaseItemRepo: Repository<PurchaseOrderItem>,
    @InjectRepository(SkuInventory)
    private readonly inventoryRepo: Repository<SkuInventory>,
    @InjectRepository(InventoryMovement)
    private readonly movementRepo: Repository<InventoryMovement>,
    @InjectRepository(ProductSku)
    private readonly skuRepo: Repository<ProductSku>,
    private readonly dataSource: DataSource,
  ) {}

  // ---------------------------------------------------------------------------
  // 记账
  // ---------------------------------------------------------------------------

  /**
   * 销售订单应收（幂等）。
   *
   * 同一订单重复同步只更新金额，不重复插入。
   * 取消的订单：**冲回**（写一条负数的 receivable 冲正流水），而不是留着不管。
   * 以前这里 `if (cancelled) return null` —— 取消 10 单后应收合计仍然多出 10 单的钱。
   *
   * 冲回用同一唯一键下的另一条 refId（`<订单号>:reversal`），
   * 不删原记录：财务流水只追加，保留「收过再冲回」的痕迹。
   */
  async recordOrderReceivable(order: Pick<SalesOrder, 'platformOrderId' | 'totalAmount' | 'status' | 'orderedAt'>) {
    const amount = Math.round(Number(order.totalAmount || 0) * 100) / 100;

    if (order.status === 'cancelled') {
      const existing = await this.entryRepo.findOne({
        where: { entryType: 'receivable', refType: 'order', refId: order.platformOrderId },
      });
      if (!existing) return null;
      // 冲回已记的应收：写负数流水，金额等于原应收
      const reversalRefId = `${order.platformOrderId}:reversal`;
      const reversal = await this.entryRepo.findOne({
        where: { entryType: 'receivable', refType: 'order', refId: reversalRefId },
      });
      if (reversal) return reversal;
      return this.entryRepo.save(
        this.entryRepo.create({
          entryType: 'receivable',
          refType: 'order',
          refId: reversalRefId,
          amount: -Math.abs(Number(existing.amount) || 0),
          currency: 'CNY',
          occurredAt: order.orderedAt ?? new Date(),
          remark: '订单取消冲回应收',
        }),
      );
    }

    const existing = await this.entryRepo.findOne({
      where: { entryType: 'receivable', refType: 'order', refId: order.platformOrderId },
    });
    if (existing) {
      if (Number(existing.amount) !== amount) {
        existing.amount = amount;
        await this.entryRepo.save(existing);
      }
      return existing;
    }
    return this.entryRepo.save(
      this.entryRepo.create({
        entryType: 'receivable',
        refType: 'order',
        refId: order.platformOrderId,
        amount,
        currency: 'CNY',
        occurredAt: order.orderedAt ?? new Date(),
        remark: '销售订单应收',
      }),
    );
  }

  /**
   * 采购单应付（幂等）。
   *
   * 已取消的采购单同样冲回（写一条负数 payable 流水），
   * 否则「已下单未入库 → 取消」后应付余额里还挂着这笔钱。
   */
  async recordPurchasePayable(po: Pick<PurchaseOrder, 'poNo' | 'totalAmount' | 'status' | 'orderedAt'>) {
    const amount = Math.round(Number(po.totalAmount || 0) * 100) / 100;

    if (po.status === 'cancelled') {
      const existing = await this.entryRepo.findOne({
        where: { entryType: 'payable', refType: 'purchase', refId: po.poNo },
      });
      if (!existing) return null;
      const reversalRefId = `${po.poNo}:reversal`;
      const reversal = await this.entryRepo.findOne({
        where: { entryType: 'payable', refType: 'purchase', refId: reversalRefId },
      });
      if (reversal) return reversal;
      return this.entryRepo.save(
        this.entryRepo.create({
          entryType: 'payable',
          refType: 'purchase',
          refId: reversalRefId,
          amount: -Math.abs(Number(existing.amount) || 0),
          currency: 'CNY',
          occurredAt: po.orderedAt ?? new Date(),
          remark: '采购单取消冲回应付',
        }),
      );
    }

    const existing = await this.entryRepo.findOne({
      where: { entryType: 'payable', refType: 'purchase', refId: po.poNo },
    });
    if (existing) {
      if (Number(existing.amount) !== amount) {
        existing.amount = amount;
        await this.entryRepo.save(existing);
      }
      return existing;
    }
    return this.entryRepo.save(
      this.entryRepo.create({
        entryType: 'payable',
        refType: 'purchase',
        refId: po.poNo,
        amount,
        currency: 'CNY',
        occurredAt: po.orderedAt ?? new Date(),
        remark: '采购单应付',
      }),
    );
  }

  /**
   * 采购退货冲减应付：写一条负数 payable 流水。
   *
   * refId = `<poNo>:return:<退货单号>`：同一采购单可多次部分退货，每次退货单号唯一，
   * 保证不会撞唯一键，也不会因为重复调用重复冲减（幂等）。
   */
  async recordPurchaseReturn(poNo: string, returnCode: string, amount: number) {
    const value = Math.round(Math.abs(Number(amount) || 0) * 100) / 100;
    if (value <= 0) return null;
    const refId = `${poNo}:return:${returnCode}`;
    const existing = await this.entryRepo.findOne({
      where: { entryType: 'payable', refType: 'purchase', refId },
    });
    if (existing) return existing;
    return this.entryRepo.save(
      this.entryRepo.create({
        entryType: 'payable',
        refType: 'purchase',
        refId,
        amount: -value,
        currency: 'CNY',
        occurredAt: new Date(),
        remark: `采购退货冲减应付（${returnCode}）`,
      }),
    );
  }

  /**
   * 销售退货冲减应收：写一条负数 receivable 流水。
   *
   * refId = `<订单号>:return:<退货单号>`：同一订单可多次部分退货，
   * 每次退货单号唯一，保证幂等且不撞唯一键。
   */
  async recordSalesReturn(platformOrderId: string, returnCode: string, amount: number) {
    const value = Math.round(Math.abs(Number(amount) || 0) * 100) / 100;
    if (value <= 0) return null;
    const refId = `${platformOrderId}:return:${returnCode}`;
    const existing = await this.entryRepo.findOne({
      where: { entryType: 'receivable', refType: 'order', refId },
    });
    if (existing) return existing;
    return this.entryRepo.save(
      this.entryRepo.create({
        entryType: 'receivable',
        refType: 'order',
        refId,
        amount: -value,
        currency: 'CNY',
        occurredAt: new Date(),
        remark: `销售退货冲减应收（${returnCode}）`,
      }),
    );
  }

  /** 手工登记实际收/付款。refId 服务端生成，避免与自动流水冲突 */
  async recordActual(input: {
    direction: 'in' | 'out';
    amount: number;
    occurredAt?: string;
    remark?: string;
  }) {
    const amount = Number(input.amount);
    if (!Number.isFinite(amount) || amount <= 0) {
      throw new BadRequestException('金额必须大于 0');
    }
    const refId = `manual-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    return this.entryRepo.save(
      this.entryRepo.create({
        entryType: 'actual',
        direction: input.direction,
        refType: 'manual',
        refId,
        amount: Math.round(amount * 100) / 100,
        currency: 'CNY',
        occurredAt: input.occurredAt ? new Date(input.occurredAt) : new Date(),
        remark: `${input.direction === 'in' ? '收款' : '付款'}${input.remark ? '：' + input.remark : ''}`,
      }),
    );
  }

  /** 流水列表（分页 + 类型过滤） */
  async listEntries(query: { entryType?: string; page?: number; pageSize?: number }) {
    const page = Math.max(Number(query.page) || 1, 1);
    const pageSize = Math.min(Math.max(Number(query.pageSize) || 20, 1), 100);
    const qb = this.entryRepo.createQueryBuilder('f');
    if (query.entryType) qb.andWhere('f.entryType = :t', { t: query.entryType });
    const [list, total] = await qb
      .orderBy('f.id', 'DESC')
      .skip((page - 1) * pageSize)
      .take(pageSize)
      .getManyAndCount();
    return { list, total };
  }

  // ---------------------------------------------------------------------------
  // 报表
  // ---------------------------------------------------------------------------

  /**
   * 毛利报表：按 SKU 聚合。
   *
   * 收入 = Σ(unitPrice × quantity)，成本 = Σ(costPriceSnapshot × quantity)，
   * 毛利 = 收入 − 成本。取消的订单不计入。
   * 成本用快照不用当前采购价 —— 快照在下单时冻结，改采购价不影响历史毛利。
   */
  async profitReport(options: { from?: string; to?: string; taxRate?: number } = {}) {
    const fallbackTaxRate = Math.min(Math.max(Number(options.taxRate) || 0, 0), 100);
    const qb = this.orderItemRepo
      .createQueryBuilder('item')
      .innerJoin(SalesOrder, 'o', 'o.id = item.orderId')
      .select('item.skuCode', 'skuCode')
      // 净销量 = 购买数量 − 已退货数量；退货后收入和成本都要扣掉
      .addSelect('SUM(item.quantity - COALESCE(item.returnedQty, 0))', 'quantity')
      .addSelect(
        'SUM(item.unitPrice * (item.quantity - COALESCE(item.returnedQty, 0)))',
        'revenue',
      )
      .addSelect(
        'SUM(item.costPriceSnapshot * (item.quantity - COALESCE(item.returnedQty, 0)))',
        'cost',
      )
      // 价税拆分：订单税率为 0 时用传入的默认税率（导出接口可带 taxRate）
      .addSelect(
        `SUM(item.unitPrice * (item.quantity - COALESCE(item.returnedQty, 0))
          / (1 + (CASE WHEN o.taxRate > 0 THEN o.taxRate ELSE :fallbackTaxRate END) / 100))`,
        'revenueExTax',
      )
      .setParameter('fallbackTaxRate', fallbackTaxRate)
      .where('o.status != :cancelled', { cancelled: 'cancelled' });
    if (options.from) qb.andWhere('o.orderedAt >= :from', { from: options.from });
    if (options.to) qb.andWhere('o.orderedAt <= :to', { to: options.to });
    const rows = await qb.groupBy('item.skuCode').orderBy('revenue', 'DESC').getRawMany();

    const items = rows.map((row) => {
      const revenue = Math.round((Number(row.revenue) || 0) * 100) / 100;
      const cost = Math.round((Number(row.cost) || 0) * 100) / 100;
      const grossProfit = Math.round((revenue - cost) * 100) / 100;
      const revenueExTax = Math.round((Number(row.revenueExTax) || 0) * 100) / 100;
      const taxAmount = Math.round((revenue - revenueExTax) * 100) / 100;
      return {
        skuCode: row.skuCode,
        quantity: Number(row.quantity) || 0,
        revenue,
        revenueExTax,
        taxAmount,
        cost,
        grossProfit,
        marginRate: revenue > 0 ? Math.round((grossProfit / revenue) * 10000) / 10000 : 0,
      };
    });
    const totals = items.reduce(
      (acc, item) => ({
        revenue: Math.round((acc.revenue + item.revenue) * 100) / 100,
        revenueExTax: Math.round((acc.revenueExTax + item.revenueExTax) * 100) / 100,
        taxAmount: Math.round((acc.taxAmount + item.taxAmount) * 100) / 100,
        cost: Math.round((acc.cost + item.cost) * 100) / 100,
        grossProfit: Math.round((acc.grossProfit + item.grossProfit) * 100) / 100,
      }),
      { revenue: 0, revenueExTax: 0, taxAmount: 0, cost: 0, grossProfit: 0 },
    );
    return {
      items,
      totals: {
        ...totals,
        marginRate:
          totals.revenue > 0
            ? Math.round((totals.grossProfit / totals.revenue) * 10000) / 10000
            : 0,
      },
    };
  }

  /**
   * 对账报表：
   * - 应收合计（receivable）与实收（actual 且 direction=in）；
   * - 应付合计（payable）与实付（actual 且 direction=out）；
   * - 应收余额 = 应收 − 实收，应付余额 = 应付 − 实付。
   *
   * 方向读 direction 字段，不再看备注文字 —— 备注是用户自由输入，
   * 「收到客户付款」这类句子以前会被误判成付款。历史数据没 direction 时
   * 才回退到旧的备注前缀规则。
   */
  async reconciliationReport() {
    const sumBy = async (entryType: string) => {
      const row = await this.entryRepo
        .createQueryBuilder('f')
        .select('COALESCE(SUM(f.amount), 0)', 'total')
        .where('f.entryType = :t', { t: entryType })
        .getRawOne();
      return Math.round((Number(row?.total) || 0) * 100) / 100;
    };
    const receivable = await sumBy('receivable');
    const payable = await sumBy('payable');

    const actualRows = await this.entryRepo.find({ where: { entryType: 'actual' } });
    let received = 0;
    let paid = 0;
    for (const row of actualRows) {
      const amount = Number(row.amount) || 0;
      // 优先用方向字段；为空时回退旧数据的前缀规则
      const direction =
        row.direction ?? (row.remark.startsWith('收款') ? 'in' : row.remark.startsWith('付款') ? 'out' : null);
      if (direction === 'in') received += amount;
      else if (direction === 'out') paid += amount;
    }
    received = Math.round(received * 100) / 100;
    paid = Math.round(paid * 100) / 100;

    return {
      receivable,
      payable,
      received,
      paid,
      receivableBalance: Math.round((receivable - received) * 100) / 100,
      payableBalance: Math.round((payable - paid) * 100) / 100,
    };
  }

  /**
   * 库存报表：在库 / 预留 / 在途 / 库存价值 / 滞销天数。
   *
   * 库存价值 = onHand × 移动加权平均成本（avgCost，采购入库时重算）；
   * avgCost 仍为 0 时回落到 product_skus.costPrice（老数据/未入库过）。
   * 周转天数 = 30 天内出库数量 / 30 → 日均出库；周转天数 = 在库 / 日均出库。
   * 没有出库记录的 SKU 周转天数为 null（而不是 0，0 会被误读成「马上卖完」）。
   */
  async inventoryReport() {
    const rows = await this.inventoryRepo.find();
    const skuCodes = rows.map((row) => row.skuCode);
    const priceRows = skuCodes.length
      ? await this.skuRepo
          .createQueryBuilder('sku')
          .select(['sku.skuCode', 'sku.costPrice'])
          .where('sku.skuCode IN (:...codes)', { codes: skuCodes })
          .getMany()
      : [];
    const priceMap = new Map<string, number>();
    for (const row of priceRows) {
      priceMap.set(row.skuCode, Number(row.costPrice) || 0);
    }

    // 近 30 天出库数量（delta < 0 的流水）
    const since = new Date(Date.now() - 30 * 24 * 3600 * 1000);
    const outRows = skuCodes.length
      ? await this.movementRepo
          .createQueryBuilder('m')
          .select('m.skuCode', 'skuCode')
          .addSelect('SUM(CASE WHEN m.delta < 0 THEN -m.delta ELSE 0 END)', 'outQty')
          .where('m.createdAt >= :since', { since })
          .andWhere('m.skuCode IN (:...codes)', { codes: skuCodes })
          .groupBy('m.skuCode')
          .getRawMany()
      : [];
    const outMap = new Map<string, number>();
    for (const row of outRows) outMap.set(row.skuCode, Number(row.outQty) || 0);

    return rows.map((row) => {
      const invAvg = Number(row.avgCost) || 0;
      const costPrice = invAvg > 0 ? invAvg : (priceMap.get(row.skuCode) ?? 0);
      const outQty30 = outMap.get(row.skuCode) ?? 0;
      const dailyOut = outQty30 / 30;
      return {
        skuCode: row.skuCode,
        warehouse: row.warehouse,
        onHand: row.onHand,
        reserved: row.reserved,
        inTransit: row.inTransit,
        available: Math.max(Number(row.onHand) - Number(row.reserved), 0),
        safetyStock: row.safetyStock,
        costPrice,
        stockValue: Math.round(Number(row.onHand) * costPrice * 100) / 100,
        outQty30,
        turnoverDays: dailyOut > 0 ? Math.round((Number(row.onHand) / dailyOut) * 10) / 10 : null,
      };
    });
  }

  /**
   * 库存周转与滞销预警报表（阶段五补充）。
   *
   * 在库存报表基础上派生，不需要新表：
   * - turnoverDays：在库 / 日均出库（近 30 天），无出库为 null；
   * - 周转评级：<30 天畅品、30–90 天正常、>90 天积压、null 无动销；
   * - 滞销：近 30 天零出库且仍有在库，占用资金 = 在库 × 采购价。
   *
   * 按占用资金倒序，让「压了最多钱的死库存」排在最前。
   * `thresholdDays` 可调（默认 90）：超过视为积压。
   */
  async turnoverReport(options: { thresholdDays?: number; slowOnly?: boolean } = {}) {
    const threshold = Math.max(Number(options.thresholdDays) || 90, 1);
    // 复用库存报表的聚合口径
    const base = await this.inventoryReport();

    const classify = (turnoverDays: number | null): string => {
      if (turnoverDays === null) return '无动销';
      if (turnoverDays < 30) return '畅品';
      if (turnoverDays <= threshold) return '正常';
      return '积压';
    };

    const rows = base.map((row) => ({
      ...row,
      turnoverLevel: classify(row.turnoverDays),
      slowMoving: row.outQty30 === 0 && Number(row.onHand) > 0,
    }));

    const slow = rows.filter((r) => r.slowMoving);
    const stockValue = Math.round(rows.reduce((s, r) => s + r.stockValue, 0) * 100) / 100;
    const slowStockValue = Math.round(slow.reduce((s, r) => s + r.stockValue, 0) * 100) / 100;
    const totals = {
      skuCount: rows.length,
      stockValue,
      slowSkuCount: slow.length,
      // 滞销占款：滞销 SKU 的库存价值合计
      slowStockValue,
      backlogSkuCount: rows.filter((r) => r.turnoverLevel === '积压').length,
      slowValueRatio:
        stockValue > 0
          ? Math.round((slowStockValue / stockValue) * 10000) / 10000
          : 0,
    };

    return {
      rows: options.slowOnly ? slow : rows,
      totals,
      thresholdDays: threshold,
    };
  }
}
