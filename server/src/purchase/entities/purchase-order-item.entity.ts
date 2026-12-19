import { Column, Entity, Index, JoinColumn, ManyToOne } from 'typeorm';
import { PurchaseOrder } from './purchase-order.entity';

const decimalTransformer = {
  to: (value?: number | null) => value ?? 0,
  from: (value: string | number | null) => (value === null ? 0 : Number(value)),
};

/**
 * 采购明细。
 *
 * `receivedQty` 记已入库数量，支持分批到货：仓库先收一半，rest 后补。
 * 每行 receivedQty ≤ quantity 由入库逻辑保证；重复入库会被拦掉。
 */
@Entity('purchase_order_items')
@Index('IDX_purchase_order_items_po', ['poId'])
@Index('IDX_purchase_order_items_sku', ['skuCode'])
export class PurchaseOrderItem {
  @Column({ type: 'int', primary: true, generated: true })
  id: number;

  @Column({ type: 'int' })
  poId: number;

  @ManyToOne(() => PurchaseOrder, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'poId' })
  order?: PurchaseOrder;

  @Column({ type: 'varchar', length: 100, default: '' })
  skuCode: string;

  @Column({ type: 'varchar', length: 255, default: '' })
  productName: string;

  @Column({ type: 'int', default: 0 })
  quantity: number;

  @Column({
    type: 'decimal',
    precision: 12,
    scale: 2,
    default: 0,
    transformer: decimalTransformer,
  })
  unitCost: number;

  @Column({ type: 'int', default: 0 })
  receivedQty: number;

  /** 已退货数量（方向二）；可退数量 = receivedQty − returnedQty，不能超过 */
  @Column({ type: 'int', default: 0 })
  returnedQty: number;

  @Column({ type: 'timestamp', default: () => 'CURRENT_TIMESTAMP' })
  createdAt: Date;
}
