import { Column, Entity, Index } from 'typeorm';
import { BaseEntity } from '../../../common/entities/base.entity';

/**
 * 一次批量发布的汇总。
 *
 * 记录「谁在什么时候对哪些店铺发了多少商品」，以及各状态的计数。
 * 计数是冗余字段：列表页要显示进度，每次都 count 子表在商品多的时候会明显变慢。
 */
@Entity('miaoshou_publish_jobs')
@Index('IDX_miaoshou_publish_jobs_status', ['status'])
@Index('IDX_miaoshou_publish_jobs_created', ['createdAt'])
export class MiaoshouPublishJob extends BaseEntity {
  /** 本次发布涉及的店铺 ID；存 JSON，因为一次可以发给多个店铺 */
  @Column({ type: 'json' })
  shopIds: number[];

  @Column({ type: 'int', default: 0 }) totalItems: number;
  @Column({ type: 'int', default: 0 }) succeededItems: number;
  @Column({ type: 'int', default: 0 }) failedItems: number;
  /** 已提交但妙手还没回写结果的数量 */
  @Column({ type: 'int', default: 0 }) unknownItems: number;

  /**
   * running | partial（有失败/未确定）| succeeded | failed
   * 用 varchar 而非 enum：后续可能增加 cancelled，改 enum 要 ALTER。
   */
  @Column({ type: 'varchar', length: 20, default: 'running' })
  status: string;

  @Column({ type: 'varchar', length: 64, default: '' })
  createdBy: string;

  /** 贯穿日志的请求号，出问题时用它串起整条链路 */
  @Column({ type: 'varchar', length: 64, default: '' })
  requestId: string;
}
