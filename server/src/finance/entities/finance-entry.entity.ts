import { Column, Entity, Index, Unique } from 'typeorm';

const decimalTransformer = {
  to: (value?: number | null) => value ?? 0,
  from: (value: string | number | null) => (value === null ? 0 : Number(value)),
};

/**
 * 财务流水（ERP 阶段五）。
 *
 * 只追加、不修改。三条线：
 * - receivable：卖出去该收的钱（来自销售订单）；
 * - payable：买进来该付的钱（来自采购单）；
 * - actual：实际收/付款（手工登记）。
 *
 * 唯一键 (entryType, refType, refId) 是幂等的根：同一订单的应收只记一次。
 */
@Entity('finance_entries')
@Unique('UQ_finance_entries_ref', ['entryType', 'refType', 'refId'])
@Index('IDX_finance_entries_type', ['entryType'])
@Index('IDX_finance_entries_occurred', ['occurredAt'])
export class FinanceEntry {
  @Column({ type: 'int', primary: true, generated: true })
  id: number;

  /** receivable | payable | actual */
  @Column({ type: 'varchar', length: 20 })
  entryType: string;

  /**
   * 实际收/付的方向：in=收款，out=付款；应收应付行留空。
   *
   * 不再用 remark 文字判断 —— 备注里带「收款」二字不代表方向，
   * 用户填「收到客户付款」曾被误判成付款，对账余额跟着错。
   */
  @Column({ type: 'varchar', length: 8, nullable: true })
  direction: 'in' | 'out' | null;

  /** order | purchase | manual */
  @Column({ type: 'varchar', length: 20 })
  refType: string;

  @Column({ type: 'varchar', length: 80, default: '' })
  refId: string;

  @Column({
    type: 'decimal',
    precision: 14,
    scale: 2,
    default: 0,
    transformer: decimalTransformer,
  })
  amount: number;

  @Column({ type: 'varchar', length: 8, default: 'CNY' })
  currency: string;

  @Column({ type: 'timestamp', nullable: true })
  occurredAt: Date | null;

  @Column({ type: 'varchar', length: 255, default: '' })
  remark: string;

  @Column({ type: 'timestamp', default: () => 'CURRENT_TIMESTAMP' })
  createdAt: Date;
}
