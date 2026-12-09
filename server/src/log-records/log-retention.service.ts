import { Logger, Injectable, OnModuleInit } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { LessThan, Repository } from 'typeorm';
import { LogRecord } from './entities/log-record.entity';
import { runScheduledTick } from '../common/runtime/distributed-lease';

/**
 * 日志保留策略。
 *
 * `log_records` 会随每个写操作增长，此前没有任何清理，长期运行后表体积只增不减，
 * 最终拖慢「操作日志」列表查询（该表只有主键索引，按时间倒序分页会全表扫描）。
 *
 * 这里按天数分批删除：
 * - 分批是为了避免一次大 DELETE 长时间锁表、把连接池占满；
 * - 每轮最多处理 `MAX_ROUNDS` 批，跑不完留到下一轮，宁可慢也不阻塞业务；
 * - 复用 `runScheduledTick` 的集群租约，多实例部署时只有一个实例执行。
 */
const DEFAULT_RETENTION_DAYS = 90;
/** 单批删除条数：控制在毫秒级，远小于锁等待阈值 */
const BATCH_SIZE = 500;
/** 单轮最多删几批，跑不完下一轮继续 */
const MAX_ROUNDS = 20;
/** 收到清理信号后多久检查一次（12 小时；日志不是实时数据，没必要频繁扫） */
const TICK_INTERVAL_MS = 12 * 60 * 60 * 1000;
/** 租约有效期：单轮 20 批 × 500 条，给足 10 分钟 */
const LEASE_TTL_MS = 10 * 60 * 1000;

export interface LogRetentionOptions {
  /** 保留天数；<= 0 表示关闭清理 */
  retentionDays: number;
  /** 单批删除条数 */
  batchSize?: number;
  /** 单轮最多处理批次 */
  maxRounds?: number;
}

/**
 * 计算截止时间。抽成纯函数，便于用固定时间做单测（不想在用例里造 Date）。
 */
export function retentionCutoff(now: Date, retentionDays: number): Date {
  return new Date(now.getTime() - retentionDays * 24 * 60 * 60 * 1000);
}

/**
 * 判定是否需要清理。抽出策略判断，避免测试必须构造真实仓库。
 */
export function shouldPurge(retentionDays: number): boolean {
  return Number.isFinite(retentionDays) && retentionDays > 0;
}

@Injectable()
export class LogRetentionService implements OnModuleInit {
  private readonly logger = new Logger(LogRetentionService.name);
  private timer?: ReturnType<typeof setInterval>;

  constructor(
    @InjectRepository(LogRecord)
    private readonly repository: Repository<LogRecord>,
  ) {}

  private get retentionDays(): number {
    const raw = Number(process.env.LOG_RETENTION_DAYS ?? DEFAULT_RETENTION_DAYS);
    return Number.isFinite(raw) ? raw : DEFAULT_RETENTION_DAYS;
  }

  onModuleInit(): void {
    if (!shouldPurge(this.retentionDays)) {
      this.logger.log('操作日志清理已关闭（LOG_RETENTION_DAYS<=0）');
      return;
    }
    this.logger.log(
      `操作日志保留 ${this.retentionDays} 天，每 12 小时检查一次`,
    );
    this.timer = setInterval(() => void this.scheduledTick(), TICK_INTERVAL_MS);
    // 不阻止进程退出（和项目内其他定时器一致）
    this.timer.unref?.();
    // 启动后延迟一会儿再扫，避开启动期的连接与迁移压力
    setTimeout(() => void this.scheduledTick(), 60_000).unref?.();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  /**
   * 定时入口：同一时刻全集群只有一份在执行。
   *
   * 本身不抛错（`runScheduledTick` 内部已兜住），这里只负责把参数传对。
   */
  async scheduledTick(): Promise<void> {
    await runScheduledTick('log-retention', LEASE_TTL_MS, () =>
      this.purge(),
    );
  }

  /**
   * 分批删除过期日志，返回实际删除条数。
   *
   * 用 `createdAt < cutoff` 而不是软删除标记：日志属于可丢弃数据，
   * 物理删除才能真的回收空间。
   */
  async purge(
    options: Partial<LogRetentionOptions> & { now?: Date } = {},
  ): Promise<number> {
    const days = options.retentionDays ?? this.retentionDays;
    if (!shouldPurge(days)) return 0;

    const batchSize = options.batchSize ?? BATCH_SIZE;
    const maxRounds = options.maxRounds ?? MAX_ROUNDS;
    const cutoff = retentionCutoff(options.now ?? new Date(), days);

    let removed = 0;
    for (let round = 0; round < maxRounds; round += 1) {
      // 先取 id 再按 id 删：MySQL 不允许 DELETE 直接带 LIMIT 与子查询组合，
      // 两步走还能让每批都命中主键，代价稳定。
      const rows = await this.repository.find({
        select: { id: true },
        where: { createdAt: LessThan(cutoff) },
        order: { id: 'ASC' },
        take: batchSize,
        withDeleted: true,
      });
      if (!rows.length) break;

      const ids = rows.map((row) => row.id);
      const result = await this.repository.delete(ids);
      const affected = result.affected ?? 0;
      removed += affected;
      if (affected < batchSize) break;
    }

    if (removed > 0) {
      this.logger.log(
        `已清理 ${removed} 条早于 ${cutoff.toISOString()} 的操作日志`,
      );
    }
    return removed;
  }
}
