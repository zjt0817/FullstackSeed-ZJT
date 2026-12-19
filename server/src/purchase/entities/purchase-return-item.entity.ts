import { Column, Entity, Index, JoinColumn, ManyToOne } from 'typeorm';
import { PurchaseReturn } from './purchase-return.entity';

@Entity('purchase_return_items')
@Index('IDX_purchase_return_items_return', ['returnId'])
@Index('IDX_purchase_return_items_sku', ['skuCode'])
export class PurchaseReturnItem {
  @Column({ type: 'int', primary: true, generated: true })
  id: number;

  @Column({ type: 'int' })
  returnId: number;

  @ManyToOne(() => PurchaseReturn, (ret) => ret.items, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'returnId' })
  purchaseReturn?: PurchaseReturn;

  @Column({ type: 'int' })
  poItemId: number;

  @Column({ type: 'varchar', length: 100 })
  skuCode: string;

  @Column({ type: 'int', default: 0 })
  quantity: number;

  @Column({
    type: 'decimal',
    precision: 12,
    scale: 2,
    default: 0,
    transformer: {
      to: (v?: number | null) => v ?? 0,
      from: (v: string | number | null) => (v === null ? 0 : Number(v)),
    },
  })
  unitCost: number;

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
  amount: number;

  @Column({ type: 'timestamp', default: () => 'CURRENT_TIMESTAMP' })
  createdAt: Date;
}
