import { Column, Entity, Index, JoinColumn, ManyToOne } from 'typeorm';
import { SalesOrder } from './sales-order.entity';

const decimalTransformer = {
  to: (value?: number | null) => value ?? 0,
  from: (value: string | number | null) => (value === null ? 0 : Number(value)),
};

/**
 * 订单明细。
 *
 * `costPriceSnapshot` 在下单时冻结：冻结当时的采购价，后续改采购价
 * 不会污染历史毛利 —— 这是 ERP 里最容易做错、也最贵的一处。
 */
@Entity('sales_order_items')
@Index('IDX_sales_order_items_order', ['orderId'])
@Index('IDX_sales_order_items_sku', ['skuCode'])
export class SalesOrderItem {
  @Column({ type: 'int', primary: true, generated: true })
  id: number;

  @Column({ type: 'int' })
  orderId: number;

  @ManyToOne(() => SalesOrder, (order) => order.items, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'orderId' })
  order?: SalesOrder;

  @Column({ type: 'varchar', length: 100, default: '' })
  skuCode: string;

  @Column({ type: 'varchar', length: 255, default: '' })
  productName: string;

  @Column({ type: 'int', default: 1 })
  quantity: number;

  @Column({
    type: 'decimal',
    precision: 12,
    scale: 2,
    default: 0,
    transformer: decimalTransformer,
  })
  unitPrice: number;

  @Column({
    type: 'decimal',
    precision: 12,
    scale: 2,
    default: 0,
    transformer: decimalTransformer,
  })
  costPriceSnapshot: number;

  /** 已退货数量（方向二）；可退 = quantity − returnedQty */
  @Column({ type: 'int', default: 0 })
  returnedQty: number;

  @Column({ type: 'timestamp', default: () => 'CURRENT_TIMESTAMP' })
  createdAt: Date;
}
