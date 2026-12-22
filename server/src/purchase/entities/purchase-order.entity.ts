import { Column, Entity, Index } from 'typeorm';

const decimalTransformer = {
  to: (value?: number | null) => value ?? 0,
  from: (value: string | number | null) => (value === null ? 0 : Number(value)),
};

/**
 * 采购单（ERP 阶段四）。
 *
 * 状态：draft（草稿）→ ordered（已下单）→ received（已入库，可分批）→ cancelled。
 * 入库只允许在 ordered 状态下做，且每行 receivedQty 不能超过 quantity：
 * 入库是库存的入口，必须能防重复、防超收。
 */
@Entity('purchase_orders')
@Index('UQ_purchase_orders_po_no', ['poNo'], { unique: true })
@Index('IDX_purchase_orders_supplier', ['supplierId'])
@Index('IDX_purchase_orders_status', ['status'])
export class PurchaseOrder {
  @Column({ type: 'int', primary: true, generated: true })
  id: number;

  /** 采购单号，人工或系统生成，唯一 */
  @Column({ type: 'varchar', length: 40 })
  poNo: string;

  @Column({ type: 'int', nullable: true })
  supplierId: number | null;

  /** draft | ordered | received | cancelled */
  @Column({ type: 'varchar', length: 20, default: 'draft' })
  status: string;

  @Column({
    type: 'decimal',
    precision: 14,
    scale: 2,
    default: 0,
    transformer: decimalTransformer,
  })
  totalAmount: number;

  /** 入库仓库（明细入库时用这个） */
  @Column({ type: 'varchar', length: 64, default: 'default' })
  warehouse: string;

  /** 税率（百分比，13 = 13%）；金额是含税金额，报表/导出时拆分价税 */
  @Column({
    type: 'decimal',
    precision: 5,
    scale: 2,
    default: 0,
    transformer: decimalTransformer,
  })
  taxRate: number;

  @Column({ type: 'varchar', length: 255, default: '' })
  remark: string;

  @Column({ type: 'varchar', length: 64, default: '' })
  createdBy: string;

  @Column({ type: 'timestamp', nullable: true })
  orderedAt: Date | null;

  @Column({ type: 'timestamp', nullable: true })
  receivedAt: Date | null;

  /**
   * 应付记账失败原因。记账成功时为空串。
   * 此前失败只写日志、接口照常成功，对账时这笔应付会凭空消失。
   */
  @Column({ type: 'varchar', length: 500, default: '' })
  financeError: string;

  @Column({ type: 'timestamp', default: () => 'CURRENT_TIMESTAMP' })
  createdAt: Date;

  @Column({ type: 'timestamp', default: () => 'CURRENT_TIMESTAMP' })
  updatedAt: Date;
}
