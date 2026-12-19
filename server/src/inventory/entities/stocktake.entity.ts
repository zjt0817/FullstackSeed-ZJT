import { Column, Entity, Index, OneToMany } from 'typeorm';
import { StocktakeItem } from './stocktake-item.entity';

/**
 * 库存盘点单（方向二，第 1 项）。
 *
 * 生命周期：draft（建单快照在库）→ posted（按差异过账）→ 不可改。
 * 差异 = countedQty − systemQty；过账时正数写手动入库流水、负数写出库流水。
 */
@Entity('inventory_stocktakes')
@Index('IDX_inventory_stocktakes_status', ['status'])
export class Stocktake {
  @Column({ type: 'int', primary: true, generated: true })
  id: number;

  @Column({ type: 'varchar', length: 40 })
  code: string;

  @Column({ type: 'varchar', length: 64, default: 'default' })
  warehouse: string;

  /** draft | posted | cancelled */
  @Column({ type: 'varchar', length: 20, default: 'draft' })
  status: string;

  @Column({ type: 'varchar', length: 255, default: '' })
  remark: string;

  @Column({ type: 'varchar', length: 64, default: '' })
  createdBy: string;

  @Column({ type: 'timestamp', nullable: true })
  postedAt: Date | null;

  @Column({ type: 'timestamp', default: () => 'CURRENT_TIMESTAMP' })
  createdAt: Date;

  @Column({ type: 'timestamp', default: () => 'CURRENT_TIMESTAMP' })
  updatedAt: Date;

  @OneToMany(() => StocktakeItem, (item) => item.stocktake)
  items?: StocktakeItem[];
}
