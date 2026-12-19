import { Column, Entity, Index, OneToMany } from 'typeorm';
import { PurchaseReturnItem } from './purchase-return-item.entity';

/**
 * 采购退货单（方向二，第 2 项）。
 *
 * 一次退货一张单；明细行只允许退「已入库且未退过」的数量（receivedQty − returnedQty）。
 * 退货过账时：库存 onHand 扣减 + 写 purchase_return 流水 + 应付冲减（负数 payable）。
 */
@Entity('purchase_returns')
@Index('UQ_purchase_returns_code', ['code'], { unique: true })
@Index('IDX_purchase_returns_po', ['poId'])
export class PurchaseReturn {
  @Column({ type: 'int', primary: true, generated: true })
  id: number;

  @Column({ type: 'varchar', length: 40 })
  code: string;

  @Column({ type: 'int' })
  poId: number;

  @Column({ type: 'varchar', length: 40 })
  poNo: string;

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

  @Column({ type: 'varchar', length: 255, default: '' })
  remark: string;

  @Column({ type: 'varchar', length: 64, default: '' })
  createdBy: string;

  @Column({ type: 'timestamp', default: () => 'CURRENT_TIMESTAMP' })
  createdAt: Date;

  @OneToMany(() => PurchaseReturnItem, (item) => item.purchaseReturn)
  items?: PurchaseReturnItem[];
}
