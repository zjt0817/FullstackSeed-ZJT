import { Column, Entity, Index } from 'typeorm';

/**
 * 库存流水（只追加，不修改）。
 *
 * 每条变更一条记录：delta 正=入库、负=出库；type 标明来源：
 *   order_ship（订单发货扣减）/ order_cancel（取消回补）/ purchase_in（采购入库）/
 *   manual_adjust（人工调整）/ return（退货回补）。
 *
 * refId 关联业务单号（订单号 / 采购单号），方便从任一端反查。
 */
@Entity('inventory_movements')
@Index('IDX_inventory_movements_sku', ['skuCode'])
@Index('IDX_inventory_movements_created', ['createdAt'])
@Index('IDX_inventory_movements_type', ['type'])
export class InventoryMovement {
  @Column({ type: 'int', primary: true, generated: true })
  id: number;

  @Column({ type: 'varchar', length: 100 })
  skuCode: string;

  @Column({ type: 'varchar', length: 64, default: 'default' })
  warehouse: string;

  /** 正=入库，负=出库 */
  @Column({ type: 'int' })
  delta: number;

  @Column({ type: 'varchar', length: 24 })
  type: string;

  @Column({ type: 'varchar', length: 80, default: '' })
  refId: string;

  @Column({ type: 'varchar', length: 255, default: '' })
  note: string;

  @Column({ type: 'varchar', length: 64, default: '' })
  operator: string;

  @Column({ type: 'timestamp', default: () => 'CURRENT_TIMESTAMP' })
  createdAt: Date;
}
