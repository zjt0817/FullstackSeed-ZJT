import { Column, Entity, Index, JoinColumn, ManyToOne } from 'typeorm';
import { Stocktake } from './stocktake.entity';

/**
 * 盘点明细。
 *
 * systemQty 在建单时快照（当时的 onHand），countedQty 是实盘数（未录入为 NULL），
 * diff = countedQty − systemQty（未录入时为 0，过账前必须全部录入）。
 */
@Entity('inventory_stocktake_items')
@Index('IDX_inventory_stocktake_items_st', ['stocktakeId'])
@Index('IDX_inventory_stocktake_items_sku', ['skuCode'])
export class StocktakeItem {
  @Column({ type: 'int', primary: true, generated: true })
  id: number;

  @Column({ type: 'int' })
  stocktakeId: number;

  @ManyToOne(() => Stocktake, (st) => st.items, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'stocktakeId' })
  stocktake?: Stocktake;

  @Column({ type: 'varchar', length: 100 })
  skuCode: string;

  /** 建单时快照的系统在库数量 */
  @Column({ type: 'int', default: 0 })
  systemQty: number;

  /** 实盘数量；NULL = 尚未录入 */
  @Column({ type: 'int', nullable: true })
  countedQty: number | null;

  /** 差异 = countedQty − systemQty */
  @Column({ type: 'int', default: 0 })
  diff: number;

  @Column({ type: 'timestamp', default: () => 'CURRENT_TIMESTAMP' })
  createdAt: Date;

  @Column({ type: 'timestamp', default: () => 'CURRENT_TIMESTAMP' })
  updatedAt: Date;
}
