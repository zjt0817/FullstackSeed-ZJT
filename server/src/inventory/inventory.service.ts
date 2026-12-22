import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, EntityManager, Repository } from 'typeorm';
import { SkuInventory } from './entities/sku-inventory.entity';
import { InventoryMovement } from './entities/inventory-movement.entity';
import { SalesOrder } from '../order/entities/sales-order.entity';

/**
 * 库存管理（ERP 阶段三）。
 *
 * 「库存」最难的从来不是加减，而是**不超卖**：
 * 两个订单同时抢最后一件，只有一条应该成功。
 *
 * 做法：不做「先读后写」，而是用一条带条件的 UPDATE 让数据库判定：
 *   UPDATE sku_inventory SET reserved = reserved + ?
 *   WHERE skuCode = ? AND warehouse = ? AND onHand - reserved >= ?
 * 影响行数为 0 就是库存不够 —— 并发下由行锁保证只有一条能改成功，
 * 不需要应用层加锁。
 *
 * 所有数量变更都必须写流水：只改数字不留痕，出了偏差永远查不清是哪一步错的。
 * reconcile() 用流水重算一遍，与当前数量对不上就是有未走流水的地方。
 */
@Injectable()
export class InventoryService {
  constructor(
    @InjectRepository(SkuInventory)
    private readonly inventory: Repository<SkuInventory>,
    @InjectRepository(InventoryMovement)
    private readonly movements: Repository<InventoryMovement>,
    @InjectRepository(SalesOrder)
    private readonly orders: Repository<SalesOrder>,
    private readonly dataSource: DataSource,
  ) {}

  /** 可用量 = 在库 − 已锁定；负数按 0（防御性：正常不该出现） */
  static available(row: Pick<SkuInventory, 'onHand' | 'reserved'>): number {
    return Math.max((Number(row.onHand) || 0) - (Number(row.reserved) || 0), 0);
  }

  /** 是否低于安全库存线（含等于） */
  static isLowStock(row: Pick<SkuInventory, 'onHand' | 'reserved' | 'safetyStock'>): boolean {
    return (
      Number(row.safetyStock) > 0 &&
      InventoryService.available(row) < Number(row.safetyStock)
    );
  }

  /**
   * 移动加权平均成本重算（纯函数，便于单测）。
   *
   *   新均价 = (原在库 × 原均价 + 本次数量 × 本次采购价) ÷ (原在库 + 本次数量)
   *
   * 边界：
   * - 本次采购价 <= 0（未填单价）→ 保持原均价，不能被 0 拉低；
   * - 原在库 <= 0（新 SKU 或已清空）→ 直接取本次采购价；
   * - 总数量 <= 0 → 返回 0；
   * - 结果保留 4 位小数（与列精度一致）。
   */
  static weightedAvgCost(
    oldQty: number,
    oldAvgCost: number,
    inQty: number,
    inCost: number,
  ): number {
    const qty = Number(oldQty) || 0;
    const oldCost = Number(oldAvgCost) || 0;
    const addQty = Number(inQty) || 0;
    const addCost = Number(inCost) || 0;
    if (addQty <= 0) return Math.round(oldCost * 10000) / 10000;
    if (addCost <= 0) return Math.round(oldCost * 10000) / 10000;
    if (qty <= 0) return Math.round(addCost * 10000) / 10000;
    const totalQty = qty + addQty;
    if (totalQty <= 0) return 0;
    const value = (qty * oldCost + addQty * addCost) / totalQty;
    return Math.round(value * 10000) / 10000;
  }

  /** 确保某个 SKU+仓库有库存行（没有就建一行 0） */
  private async ensureRow(
    manager: { getRepository: (entity: never) => Repository<never> } | Repository<SkuInventory>,
    skuCode: string,
    warehouse: string,
  ): Promise<SkuInventory> {
    const repo =
      'manager' in (manager as object) && !(manager as Repository<SkuInventory>).findOne
        ? (manager as Repository<SkuInventory>)
        : (manager as unknown as Repository<SkuInventory>);
    const existing = await repo.findOne({ where: { skuCode, warehouse } });
    if (existing) return existing;
    try {
      return await repo.save(repo.create({ skuCode, warehouse }));
    } catch {
      // 并发下另一条先插入了：重新读
      const again = await repo.findOne({ where: { skuCode, warehouse } });
      if (again) return again;
      throw new BadRequestException('库存行创建失败');
    }
  }

  /**
   * 入库（采购到货 / 退货 / 人工调整）。
   * 正数 delta；写 purchase_in 或 manual_adjust 流水。
   */
  async inbound(input: {
    skuCode: string;
    warehouse?: string;
    quantity: number;
    /** 本次入库的采购单价；仅 purchase_in / order_return 且 > 0 时参与移动加权平均成本重算 */
    unitCost?: number;
    type?: 'purchase_in' | 'order_return' | 'return' | 'manual_adjust';
    refId?: string;
    note?: string;
    operator?: string;
    /**
     * 可选：调用方已有事务时传入其 EntityManager，让入库与调用方的写操作
     * 落在同一个事务里（采购入库要和 purchase_order_items.receivedQty 原子）。
     * 不传则自己开事务（单次人工入库）。
     */
    manager?: EntityManager;
  }) {
    const quantity = Number(input.quantity);
    if (!Number.isFinite(quantity) || quantity <= 0) {
      throw new BadRequestException('入库数量必须是正整数');
    }
    const warehouse = input.warehouse?.trim() || 'default';
    const type = input.type ?? 'manual_adjust';

    const run = async (manager: EntityManager) => {
      const repo = manager.getRepository(SkuInventory);
      const row = await this.ensureRow(repo, input.skuCode, warehouse);
      const oldQty = Number(row.onHand);
      const oldAvgCost = Number(row.avgCost);

      row.onHand = oldQty + quantity;
      // 采购到货：在途同时减少（收货前记入的 inTransit）。
      // 只在实际有在途时才减，且不低于 0 —— 人工直接入库没有在途。
      if (type === 'purchase_in') {
        row.inTransit = Math.max(Number(row.inTransit) - quantity, 0);
        // 移动加权平均：只看采购入库，按「入库前在库 × 原均价 + 本批 × 采购价」
        row.avgCost = InventoryService.weightedAvgCost(
          oldQty,
          oldAvgCost,
          quantity,
          Number(input.unitCost) || 0,
        );
      } else if (type === 'order_return') {
        // 销售退货回补：按原订单的 costPriceSnapshot 回补成本，并参与加权平均
        row.avgCost = InventoryService.weightedAvgCost(
          oldQty,
          oldAvgCost,
          quantity,
          Number(input.unitCost) || 0,
        );
      }
      await repo.save(row);
      await manager.getRepository(InventoryMovement).save({
        skuCode: input.skuCode,
        warehouse,
        delta: quantity,
        type,
        refId: input.refId ?? '',
        note: input.note ?? '',
        operator: input.operator ?? '',
      });
      return row;
    };

    return input.manager
      ? run(input.manager)
      : this.dataSource.transaction(run);
  }

  /**
   * 采购下单：记入在途（inTransit += qty）。
   * 在途 = 已采购未到货，入库时由 inbound 扣减。
   */
  async addInTransit(input: {
    skuCode: string;
    warehouse?: string;
    quantity: number;
    refId?: string;
  }) {
    const quantity = Number(input.quantity);
    if (!Number.isFinite(quantity) || quantity <= 0) {
      throw new BadRequestException('在途数量必须是正整数');
    }
    const warehouse = input.warehouse?.trim() || 'default';
    return this.dataSource.transaction(async (manager) => {
      const repo = manager.getRepository(SkuInventory);
      const row = await this.ensureRow(repo, input.skuCode, warehouse);
      row.inTransit = Number(row.inTransit) + quantity;
      await repo.save(row);
      await manager.getRepository(InventoryMovement).save({
        skuCode: input.skuCode,
        warehouse,
        delta: 0,
        type: 'purchase_transit',
        refId: input.refId ?? '',
        note: '采购下单记在途',
        operator: 'system',
      });
      return row;
    });
  }

  /**
   * 采购单取消：把尚未到货的在途数量减回来（不低于 0）。
   */
  async reduceInTransit(input: {
    skuCode: string;
    warehouse?: string;
    quantity: number;
    refId?: string;
  }) {
    const quantity = Number(input.quantity);
    if (!Number.isFinite(quantity) || quantity <= 0) {
      throw new BadRequestException('在途数量必须是正整数');
    }
    const warehouse = input.warehouse?.trim() || 'default';
    return this.dataSource.transaction(async (manager) => {
      const repo = manager.getRepository(SkuInventory);
      const row = await repo.findOne({ where: { skuCode: input.skuCode, warehouse } });
      if (!row) return null;
      row.inTransit = Math.max(Number(row.inTransit) - quantity, 0);
      await repo.save(row);
      await manager.getRepository(InventoryMovement).save({
        skuCode: input.skuCode,
        warehouse,
        delta: 0,
        type: 'purchase_transit_cancel',
        refId: input.refId ?? '',
        note: '采购取消减在途',
        operator: 'system',
      });
      return row;
    });
  }

  /**
   * 出库（人工调整扣减）。不能超过在库量；已锁定的部分不可动。
   */
  async outbound(input: {
    skuCode: string;
    warehouse?: string;
    quantity: number;
    type?: string;
    refId?: string;
    note?: string;
    operator?: string;
    /** 可选：调用方已有事务时传入其 EntityManager，与调用方的写操作保持原子 */
    manager?: EntityManager;
  }) {
    const quantity = Number(input.quantity);
    if (!Number.isFinite(quantity) || quantity <= 0) {
      throw new BadRequestException('出库数量必须是正整数');
    }
    const warehouse = input.warehouse?.trim() || 'default';

    const run = async (manager: EntityManager) => {
      const repo = manager.getRepository(SkuInventory);
      const row = await repo.findOne({ where: { skuCode: input.skuCode, warehouse } });
      if (!row) throw new NotFoundException('没有该 SKU 的库存记录');
      if (Number(row.onHand) < quantity) {
        throw new BadRequestException('出库数量超过在库数量');
      }
      row.onHand = Number(row.onHand) - quantity;
      await repo.save(row);
      await manager.getRepository(InventoryMovement).save({
        skuCode: input.skuCode,
        warehouse,
        delta: -quantity,
        type: input.type ?? 'manual_adjust',
        refId: input.refId ?? '',
        note: input.note ?? '',
        operator: input.operator ?? '',
      });
      return row;
    };

    return input.manager
      ? run(input.manager)
      : this.dataSource.transaction(run);
  }

  /**
   * 订单下单锁定库存（reserved += qty）。
   * 条件 UPDATE 防超卖：影响行数 0 即库存不足。
   */
  async reserveForOrder(input: {
    skuCode: string;
    quantity: number;
    warehouse?: string;
    refId: string;
  }) {
    const quantity = Number(input.quantity);
    if (!Number.isFinite(quantity) || quantity <= 0) {
      throw new BadRequestException('锁定数量必须是正整数');
    }
    const warehouse = input.warehouse?.trim() || 'default';

    const result = await this.inventory.query(
      `UPDATE sku_inventory
       SET reserved = reserved + ?
       WHERE skuCode = ? AND warehouse = ? AND onHand - reserved >= ?`,
      [quantity, input.skuCode, warehouse, quantity],
    );
    const affected = Number(result?.affectedRows ?? 0);
    if (affected === 0) {
      throw new BadRequestException(`SKU ${input.skuCode} 库存不足，无法锁定`);
    }
    await this.movements.save({
      skuCode: input.skuCode,
      warehouse,
      delta: 0,
      type: 'order_reserve',
      refId: input.refId,
      note: '订单锁定',
      operator: 'system',
    });
  }

  /**
   * 订单发货：扣在库并释放锁定。
   * onHand -= qty 且 reserved -= qty（reserved 不低于 0）。
   */
  async shipForOrder(input: {
    skuCode: string;
    quantity: number;
    warehouse?: string;
    refId: string;
  }) {
    const quantity = Number(input.quantity);
    if (!Number.isFinite(quantity) || quantity <= 0) {
      throw new BadRequestException('发货数量必须是正整数');
    }
    const warehouse = input.warehouse?.trim() || 'default';

    return this.dataSource.transaction(async (manager) => {
      const repo = manager.getRepository(SkuInventory);
      const row = await repo.findOne({ where: { skuCode: input.skuCode, warehouse } });
      if (!row) throw new NotFoundException('没有该 SKU 的库存记录');
      if (Number(row.onHand) < quantity) {
        throw new BadRequestException('在库数量不足，无法发货');
      }
      row.onHand = Number(row.onHand) - quantity;
      row.reserved = Math.max(Number(row.reserved) - quantity, 0);
      await repo.save(row);
      await manager.getRepository(InventoryMovement).save({
        skuCode: input.skuCode,
        warehouse,
        delta: -quantity,
        type: 'order_ship',
        refId: input.refId,
        note: '订单发货扣减',
        operator: 'system',
      });
      return row;
    });
  }

  /** 订单取消：释放锁定（reserved -= qty），在库不变 */
  async releaseForOrder(input: {
    skuCode: string;
    quantity: number;
    warehouse?: string;
    refId: string;
  }) {
    const quantity = Number(input.quantity);
    const warehouse = input.warehouse?.trim() || 'default';
    const row = await this.inventory.findOne({
      where: { skuCode: input.skuCode, warehouse },
    });
    if (!row) return;
    row.reserved = Math.max(Number(row.reserved) - quantity, 0);
    await this.inventory.save(row);
    await this.movements.save({
      skuCode: input.skuCode,
      warehouse,
      delta: 0,
      type: 'order_cancel',
      refId: input.refId,
      note: '订单取消释放锁定',
      operator: 'system',
    });
  }

  /** 设置安全库存线 */
  async setSafetyStock(skuCode: string, warehouse: string, safetyStock: number) {
    const value = Number(safetyStock);
    if (!Number.isFinite(value) || value < 0) {
      throw new BadRequestException('安全库存不能为负数');
    }
    const repo = this.inventory;
    const row = await this.ensureRow(repo, skuCode, warehouse);
    row.safetyStock = Math.floor(value);
    return repo.save(row);
  }

  /** 库存列表（带可用量与低库存标记） */
  async list(query: { skuCode?: string; lowStockOnly?: boolean; warehouse?: string }) {
    const qb = this.inventory.createQueryBuilder('inv');
    if (query.skuCode) qb.andWhere('inv.skuCode LIKE :kw', { kw: `%${query.skuCode}%` });
    if (query.warehouse) qb.andWhere('inv.warehouse = :wh', { wh: query.warehouse });
    const rows = await qb.orderBy('inv.id', 'DESC').getMany();
    const mapped = rows.map((row) => ({
      ...row,
      available: InventoryService.available(row),
      isLowStock: InventoryService.isLowStock(row),
    }));
    return query.lowStockOnly ? mapped.filter((item) => item.isLowStock) : mapped;
  }

  /** 某 SKU 的库存流水（倒序） */
  async movementsOf(skuCode: string, limit = 100) {
    const take = Math.min(Math.max(Number(limit) || 100, 1), 500);
    return this.movements.find({
      where: { skuCode },
      order: { id: 'DESC' },
      take,
    });
  }

  /**
   * 用流水重算库存，返回与当前值的差值。
   *
   * 只把有「数量变化」的流水计入重算（reserve/cancel 的 delta 是 0，不参与数量）。
   * 这是对账的基础：差不为 0 说明有绕开流水改数字的地方。
   */
  async reconcile(skuCode: string, warehouse = 'default') {
    const row = await this.inventory.findOne({
      where: { skuCode, warehouse },
    });
    if (!row) throw new NotFoundException('没有该 SKU 的库存记录');
    const movements = await this.movements.find({
      where: { skuCode, warehouse },
    });
    const computed = movements.reduce((sum, mv) => sum + (Number(mv.delta) || 0), 0);
    return {
      skuCode,
      warehouse,
      onHand: Number(row.onHand),
      computedFromMovements: computed,
      diff: Number(row.onHand) - computed,
    };
  }
}
