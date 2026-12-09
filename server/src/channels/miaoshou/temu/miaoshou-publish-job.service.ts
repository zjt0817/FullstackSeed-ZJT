import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import { MiaoshouPublishJob } from '../entities/miaoshou-publish-job.entity';
import { MiaoshouPublishJobItem } from '../entities/miaoshou-publish-job-item.entity';
import { MiaoshouPublishService } from './miaoshou-publish.service';

/**
 * 批量发布的断点续传。
 *
 * 原来的 `publishChecked` / `publishAndWait` 是「一把梭」：提交 detailIds 数组，
 * 中途失败整批重来。而妙手侧可能已经搬走了一部分，重来就会重复建品；
 * 同事也无法知道到底哪些成功了。
 *
 * 这里把批量发布拆成：
 * 1. `createJob`：落库所有待发商品（状态 pending），返回 jobId；
 * 2. `runJob`：只挑可发的行逐个提交，每个商品独立记录结果；
 * 3. `retryJob`：只重试 fail / unknown 的行，success 的不再碰。
 *
 * 流水线以下情况必须能「接着跑」而不是重来：网络抖动、妙手 429、后端重启、
 * 同事关掉浏览器。所以状态必须落库，不能放内存。
 */

/** 只有这些状态需要（或允许）再次尝试 */
const RETRYABLE_STATUSES = ['pending', 'fail', 'unknown'] as const;

/**
 * 判断某行是否需要重新提交。
 *
 * success 绝不能重发——那是唯一会造成重复商品的路径。
 * pending 说明上次没跑到，fail/unknown 说明结果不确定，都可以且应该重试。
 */
export function shouldRetryItem(status: string): boolean {
  return (RETRYABLE_STATUSES as readonly string[]).includes(status);
}

/**
 * 从若干行里挑出本次要处理的 detailId。
 *
 * `onlyRetryable=true` 用于「续传」：跳过已成功的；
 * 传 false 用于首次执行：pending 全发。
 * 两种都排除 success，这个限制不能靠调用方自觉。
 */
export function selectRunnableDetailIds(
  items: Array<{ detailId: number; status: string }>,
  onlyRetryable: boolean,
): number[] {
  const picked: number[] = [];
  const seen = new Set<number>();
  for (const item of items) {
    if (item.status === 'success') continue;
    if (onlyRetryable && !shouldRetryItem(item.status)) continue;
    if (seen.has(item.detailId)) continue;
    seen.add(item.detailId);
    picked.push(item.detailId);
  }
  return picked;
}

/** 根据逐条结果汇总出 job 的总体状态 */
export function summarizeJob(items: Array<{ status: string }>): {
  totalItems: number;
  succeededItems: number;
  failedItems: number;
  unknownItems: number;
  status: 'succeeded' | 'partial' | 'failed';
} {
  const totalItems = items.length;
  const succeededItems = items.filter((item) => item.status === 'success').length;
  const failedItems = items.filter((item) => item.status === 'fail').length;
  const unknownItems = items.filter((item) => item.status === 'unknown').length;
  // 全成功才算 succeeded；全失败才是 failed；其余（含未完成）算 partial
  const status =
    succeededItems === totalItems
      ? 'succeeded'
      : succeededItems === 0 && failedItems > 0
        ? 'failed'
        : 'partial';
  return { totalItems, succeededItems, failedItems, unknownItems, status };
}

@Injectable()
export class MiaoshouPublishJobService {
  constructor(
    @InjectRepository(MiaoshouPublishJob)
    private readonly jobs: Repository<MiaoshouPublishJob>,
    @InjectRepository(MiaoshouPublishJobItem)
    private readonly items: Repository<MiaoshouPublishJobItem>,
    private readonly publish: MiaoshouPublishService,
  ) {}

  /** 建任务：把待发商品一次性落库，状态 pending */
  async createJob(input: {
    shopIds: number[];
    detailIds: number[];
    titles?: Record<number, string>;
    createdBy?: string;
    requestId?: string;
  }): Promise<MiaoshouPublishJob> {
    if (!input.shopIds.length)
      throw new BadRequestException('至少选择一个发布店铺');
    if (!input.detailIds.length)
      throw new BadRequestException('至少选择一个待发布商品');

    return this.jobs.manager.transaction(async (manager) => {
      const jobRepo = manager.getRepository(MiaoshouPublishJob);
      const itemRepo = manager.getRepository(MiaoshouPublishJobItem);
      const job = await jobRepo.save(
        jobRepo.create({
          shopIds: input.shopIds,
          totalItems: input.detailIds.length,
          status: 'running',
          createdBy: input.createdBy ?? '',
          requestId: input.requestId ?? '',
        }),
      );
      await itemRepo.save(
        input.detailIds.map((detailId) =>
          itemRepo.create({
            jobId: job.id,
            detailId,
            title: (input.titles?.[detailId] ?? '').slice(0, 255),
            status: 'pending',
            attempts: 0,
          }),
        ),
      );
      return job;
    });
  }

  /**
   * 执行（或续传）任务。
   *
   * `onlyRetryable=true` 时只处理 fail/unknown/pending，已成功的一律跳过。
   * 每处理完一个商品就落库一次——进程中途挂掉也能从断点接着跑。
   */
  async runJob(
    jobId: number,
    options: { onlyRetryable?: boolean; waitMs?: number } = {},
  ): Promise<{
    job: MiaoshouPublishJob;
    attempted: number[];
    skipped: number[];
  }> {
    const job = await this.jobs.findOne({ where: { id: jobId } });
    if (!job) throw new NotFoundException('发布任务不存在');

    const items = await this.items.find({
      where: { jobId },
      order: { id: 'ASC' },
    });
    const attempted = selectRunnableDetailIds(
      items,
      options.onlyRetryable ?? false,
    );
    const attemptedSet = new Set(attempted);
    const skipped = items
      .map((item) => item.detailId)
      .filter((detailId) => !attemptedSet.has(detailId));

    if (attempted.length) {
      // 逐个提交而不是整批：整批提交时妙手只要有一件参数不合法就整单失败，
      // 而逐件提交能把「哪一件有问题」明确落到行上。
      for (const detailId of attempted) {
        await this.publishOne(job, detailId, options.waitMs);
      }
    }

    const refreshed = await this.items.find({ where: { jobId } });
    const summary = summarizeJob(refreshed);
    await this.jobs.update(jobId, summary);

    return {
      job: { ...job, ...summary },
      attempted,
      skipped,
    };
  }

  /** 单件发布：更新行状态，失败也要落库（否则永远停在 pending） */
  private async publishOne(
    job: MiaoshouPublishJob,
    detailId: number,
    waitMs?: number,
  ): Promise<void> {
    const item = await this.items.findOne({
      where: { jobId: job.id, detailId },
    });
    if (!item) return;

    // 先记尝试次数：即使下面的请求把进程打挂，也能看到「这件开始跑过」
    await this.items.update(item.id, { attempts: item.attempts + 1 });

    try {
      const result = await this.publish.publishAndWait({
        shopIds: job.shopIds,
        detailIds: [detailId],
        ...(waitMs ? { waitMs } : {}),
      });
      const line = (result.list ?? [])[0] as
        | Record<string, unknown>
        | undefined;
      const status = String(line?.status ?? 'unknown');
      await this.items.update(item.id, {
        status,
        reason: (line?.reason as string | null) ?? null,
        platformItemId:
          (line?.platformItemId as string | null | undefined) ?? null,
        itemEditUrl: (line?.itemEditUrl as string | null | undefined) ?? null,
      });
    } catch (error) {
      await this.items.update(item.id, {
        status: 'fail',
        reason: (error instanceof Error ? error.message : String(error)).slice(
          0,
          2000,
        ),
      });
    }
  }

  /** 只重试失败/未确定的那些行 */
  async retryJob(jobId: number, waitMs?: number) {
    return this.runJob(jobId, { onlyRetryable: true, waitMs });
  }

  /** 任务详情：给前端展示逐条进度 */
  async describeJob(jobId: number) {
    const job = await this.jobs.findOne({ where: { id: jobId } });
    if (!job) throw new NotFoundException('发布任务不存在');
    const items = await this.items.find({
      where: { jobId },
      order: { id: 'ASC' },
    });
    return {
      job,
      items: items.map((item) => ({
        detailId: item.detailId,
        title: item.title,
        status: item.status,
        reason: item.reason,
        platformItemId: item.platformItemId,
        itemEditUrl: item.itemEditUrl,
        attempts: item.attempts,
        retryable: shouldRetryItem(item.status),
      })),
    };
  }

  /** 最近的任务列表：同事要能看到「上次那批现在什么状态」 */
  async listJobs(limit = 20) {
    const jobs = await this.jobs.find({
      order: { id: 'DESC' },
      take: Math.min(Math.max(limit, 1), 100),
    });
    return jobs;
  }

  /** 批量按 detailId 查任务行，用于前端在列表页上标记「已发布过」 */
  async findItemsByDetailIds(detailIds: number[]) {
    if (!detailIds.length) return [];
    return this.items.find({
      where: { detailId: In(detailIds) },
      order: { id: 'DESC' },
    });
  }
}
