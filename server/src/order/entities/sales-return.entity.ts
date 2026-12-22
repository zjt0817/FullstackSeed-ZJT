import { Column, Entity, Index, OneToMany } from 'typeorm';
import { SalesReturnItem } from './sales-return-item.entity';

/**
 * 销售退货单（方向二，第 3 项）。
 *
 * 一次退货一张单；明细行只能退「已发货且未退过」的数量（quantity − returnedQty）。
 * 过账时：库存 onHand 回补（按原订单 costPriceSnapshot 回补成本）、
 * 写 order_return 流水、冲减应收（负数 receivable 流水）。
 */
@Entity('sales_returns')
@Index('UQ_sales_returns_code', ['code'], { unique: true })
@Index('IDX_sales_returns_order', ['orderId'])
@Index('IDX_sales_returns_platform_order', ['platformOrderId'])
export class SalesReturn {
  @Column({ type: 'int', primary: true, generated: true })
  id: number;

  @Column({ type: 'varchar', length: 40 })
  code: string;

  @Column({ type: 'int' })
  orderId: number;

  @Column({ type: 'varchar', length: 80 })
  platformOrderId: string;

  @Column({ type: 'varchar', length: 64, default: 'default' })
  warehouse: string;

  @Column({ type: 'int', default: 0 })
  totalQty: number;

  @Column({
    type: 'decimal',
    precision: 14,
    scale: 2,
    default: 0,
    transformer: {
      to: (v?: number | null) => v ?? 0,
      from: (v: string | number | null) => (v === null ? 0 : Number(v)),
    },
  })
  totalAmount: number;

  /** 退货成本合计 = Σ(数量 × 原订单 costPriceSnapshot) */
  @Column({
    type: 'decimal',
    precision: 14,
    scale: 2,
    default: 0,
    transformer: {
      to: (v?: number | null) => v ?? 0,
      from: (v: string | number | null) => (v === null ? 0 : Number(v)),
    },
  })
  totalCost: number;

  @Column({ type: 'varchar', length: 255, default: '' })
  remark: string;

  @Column({ type: 'varchar', length: 64, default: '' })
  createdBy: string;

  @Column({ type: 'timestamp', default: () => 'CURRENT_TIMESTAMP' })
  createdAt: Date;

  @OneToMany(() => SalesReturnItem, (item) => item.salesReturn)
  items?: SalesReturnItem[];
}
