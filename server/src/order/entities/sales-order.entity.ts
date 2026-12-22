import { Column, Entity, Index, OneToMany } from 'typeorm';
import { SalesOrderItem } from './sales-order-item.entity';

const decimalTransformer = {
  to: (value?: number | null) => value ?? 0,
  from: (value: string | number | null) => (value === null ? 0 : Number(value)),
};

/**
 * 销售订单（ERP 阶段二）。
 *
 * 一单一行；明细在 sales_order_items。
 * `(platform, platformOrderId)` 唯一 —— 同步任务重复拉取同一单不会产生重复行，
 * 这是幂等的根：同步接口可以随便重跑。
 */
@Entity('sales_orders')
@Index('IDX_sales_orders_shop', ['shopId'])
@Index('IDX_sales_orders_status', ['status'])
@Index('IDX_sales_orders_ordered', ['orderedAt'])
export class SalesOrder {
  @Column({ type: 'int', primary: true, generated: true })
  id: number;

  @Column({ type: 'varchar', length: 24, default: 'temu' })
  platform: string;

  @Column({ type: 'int' })
  shopId: number;

  /** 平台侧订单号（Temu 的 parentOrderSn） */
  @Column({ type: 'varchar', length: 80 })
  platformOrderId: string;

  /** pending | paid | shipped | completed | cancelled */
  @Column({ type: 'varchar', length: 24, default: 'pending' })
  status: string;

  @Column({ type: 'varchar', length: 160, nullable: true })
  buyerName: string | null;

  @Column({
    type: 'decimal',
    precision: 14,
    scale: 2,
    default: 0,
    transformer: decimalTransformer,
  })
  totalAmount: number;

  @Column({ type: 'varchar', length: 8, default: 'CNY' })
  currency: string;

  /** 税率（百分比，13 = 13%）；金额是含税金额，报表/导出时拆分价税 */
  @Column({
    type: 'decimal',
    precision: 5,
    scale: 2,
    default: 0,
    transformer: decimalTransformer,
  })
  taxRate: number;

  @Column({ type: 'timestamp', nullable: true })
  orderedAt: Date | null;

  @Column({ type: 'timestamp', nullable: true })
  paidAt: Date | null;

  @Column({ type: 'timestamp', nullable: true })
  shippedAt: Date | null;

  /**
   * 库存联动标记：同一订单重复同步时，库存只能动一次。
   * - inventoryReserved：已按订单明细锁定 reserved；
   * - inventoryShipped：已扣 onHand 并释放 reserved。
   */
  @Column({ type: 'tinyint', default: 0 })
  inventoryReserved: boolean;

  @Column({ type: 'tinyint', default: 0 })
  inventoryShipped: boolean;

  /**
   * 应收记账失败原因。记账成功时为空串。
   * 此前失败只写日志、接口照常成功，对账时这笔应收会凭空消失。
   */
  @Column({ type: 'varchar', length: 500, default: '' })
  financeError: string;

  @Column({ type: 'timestamp', default: () => 'CURRENT_TIMESTAMP' })
  createdAt: Date;

  @Column({ type: 'timestamp', default: () => 'CURRENT_TIMESTAMP' })
  updatedAt: Date;

  @OneToMany(() => SalesOrderItem, (item) => item.order)
  items?: SalesOrderItem[];
}
