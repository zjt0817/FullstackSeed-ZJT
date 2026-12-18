import { Column, Entity, Index, Unique } from 'typeorm';

/**
 * SKU 库存（ERP 阶段三）。
 *
 * 三个数量分开记：
 * - onHand：在库（实物在仓）；
 * - reserved：已锁定（已下单未发货）——不直接扣 onHand，避免订单取消时回补麻烦；
 * - inTransit：在途（已采购未到货）。
 *
 * 可用量 = onHand − reserved。超卖判断用这个值，不是 onHand。
 */
@Entity('sku_inventory')
@Unique('UQ_sku_inventory_sku_wh', ['skuCode', 'warehouse'])
@Index('IDX_sku_inventory_sku', ['skuCode'])
export class SkuInventory {
  @Column({ type: 'int', primary: true, generated: true })
  id: number;

  @Column({ type: 'varchar', length: 100 })
  skuCode: string;

  @Column({ type: 'varchar', length: 64, default: 'default' })
  warehouse: string;

  @Column({ type: 'int', default: 0 })
  onHand: number;

  /**
   * 移动加权平均成本（成本核算，2026-12 引入）。
   * 只在采购入库时重算：新均价 = (原在库×原均价 + 本次数量×本次采购价) ÷ 总数量；
   * 出库不改变均价（加权平均法，按当前均价结转成本）。
   * 订单创建时 costPriceSnapshot 优先取这里的值。
   */
  @Column({
    type: 'decimal',
    precision: 12,
    scale: 4,
    default: 0,
    transformer: {
      to: (v?: number | null) => v ?? 0,
      from: (v: string | number | null) => (v === null ? 0 : Number(v)),
    },
  })
  avgCost: number;

  @Column({ type: 'int', default: 0 })
  reserved: number;

  @Column({ type: 'int', default: 0 })
  inTransit: number;

  @Column({ type: 'int', default: 0 })
  safetyStock: number;

  @Column({ type: 'timestamp', default: () => 'CURRENT_TIMESTAMP' })
  createdAt: Date;

  @Column({ type: 'timestamp', default: () => 'CURRENT_TIMESTAMP' })
  updatedAt: Date;
}
