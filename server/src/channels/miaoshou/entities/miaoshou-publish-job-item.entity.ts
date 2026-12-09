import { Column, Entity, Index, Unique } from 'typeorm';
import { BaseEntity } from '../../../common/entities/base.entity';

/**
 * 批量发布里的单个商品。
 *
 * 这是「断点续传」的最小单位：成功的行保留 success 不再重发，
 * 失败或未确定的可以单独挑出来重试，不必整批重来。
 */
@Entity('miaoshou_publish_job_items')
@Unique('UQ_miaoshou_publish_job_items_job_detail', ['jobId', 'detailId'])
@Index('IDX_miaoshou_publish_job_items_status', ['status'])
export class MiaoshouPublishJobItem extends BaseEntity {
  @Column({ type: 'int' }) jobId: number;

  /** 妙手全托采集箱的 collectBoxDetailId */
  @Column({ type: 'int' }) detailId: number;

  @Column({ type: 'varchar', length: 255, default: '' }) title: string;

  /** pending | success | fail | unknown */
  @Column({ type: 'varchar', length: 20, default: 'pending' }) status: string;

  @Column({ type: 'text', nullable: true }) reason: string | null;

  @Column({ type: 'varchar', length: 64, nullable: true })
  platformItemId: string | null;

  @Column({ type: 'varchar', length: 512, nullable: true })
  itemEditUrl: string | null;

  /** 已尝试次数：用于识别「一直失败」的行，也便于排查上游抖动 */
  @Column({ type: 'int', default: 0 }) attempts: number;
}
