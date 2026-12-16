import { Column, Entity, Index } from 'typeorm';

/**
 * 供应商主档（ERP 阶段四）。
 *
 * 1688 采集记录里只有零散的卖家字段（openId、店铺名），这里建真正的供应商档案：
 * 可以多单采购、评估、记账期。alibabaSellerId 用于和采集数据对上。
 */
@Entity('suppliers')
@Index('IDX_suppliers_name', ['name'])
@Index('IDX_suppliers_seller', ['alibabaSellerId'])
export class Supplier {
  @Column({ type: 'int', primary: true, generated: true })
  id: number;

  @Column({ type: 'varchar', length: 160 })
  name: string;

  /** 1688 卖家标识（采集数据里的 seller.openId），用于关联 */
  @Column({ type: 'varchar', length: 80, nullable: true })
  alibabaSellerId: string | null;

  @Column({ type: 'varchar', length: 120, nullable: true })
  contact: string | null;

  /** 供应商评级，如 A/B/C 或平台评分 */
  @Column({ type: 'varchar', length: 16, nullable: true })
  rating: string | null;

  /** 账期说明，如「月结30天」「货到付款」 */
  @Column({ type: 'varchar', length: 120, nullable: true })
  paymentTerms: string | null;

  @Column({ type: 'varchar', length: 255, nullable: true })
  remark: string | null;

  @Column({ type: 'tinyint', default: 1 })
  isActive: boolean;

  @Column({ type: 'timestamp', default: () => 'CURRENT_TIMESTAMP' })
  createdAt: Date;

  @Column({ type: 'timestamp', default: () => 'CURRENT_TIMESTAMP' })
  updatedAt: Date;
}
