import { Column, Entity, Index, JoinColumn, ManyToOne } from 'typeorm';
import { SalesReturn } from './sales-return.entity';

@Entity('sales_return_items')
@Index('IDX_sales_return_items_return', ['returnId'])
@Index('IDX_sales_return_items_sku', ['skuCode'])
export class SalesReturnItem {
  @Column({ type: 'int', primary: true, generated: true })
  id: number;

  @Column({ type: 'int' })
  returnId: number;

  @ManyToOne(() => SalesReturn, (ret) => ret.items, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'returnId' })
  salesReturn?: SalesReturn;

  @Column({ type: 'int' })
  orderItemId: number;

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
  unitPrice: number;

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
  costPriceSnapshot: number;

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
