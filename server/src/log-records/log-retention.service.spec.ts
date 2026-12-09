import { LessThan } from 'typeorm';
import {
  LogRetentionService,
  retentionCutoff,
  shouldPurge,
} from './log-retention.service';
import type { LogRecord } from './entities/log-record.entity';

/**
 * 仓库替身：只实现 purge 用到的 find / delete。
 *
 * 用一个真实数组模拟表，让「分批 + 提前结束」这类行为可被验证，
 * 而不是只断言调用次数。
 */
function fakeRepository(rows: Array<{ id: number; createdAt: Date }>) {
  const deleted: number[] = [];
  return {
    rows,
    deleted,
    async find(options: {
      where: { createdAt: ReturnType<typeof LessThan> };
      take: number;
    }) {
      const cutoff = (options.where.createdAt as { value: Date }).value;
      return rows
        .filter((row) => row.createdAt.getTime() < cutoff.getTime())
        .sort((a, b) => a.id - b.id)
        .slice(0, options.take)
        .map((row) => ({ id: row.id }));
    },
    async delete(ids: number[]) {
      for (const id of ids) {
        const index = rows.findIndex((row) => row.id === id);
        if (index >= 0) rows.splice(index, 1);
      }
      deleted.push(...ids);
      return { affected: ids.length };
    },
  };
}

const serviceWith = (repo: ReturnType<typeof fakeRepository>) => {
  const service = new LogRetentionService(repo as never);
  // purge 会读 this.retentionDays（环境变量），显式传参避免依赖真实环境
  return service;
};

const daysAgo = (now: Date, days: number) =>
  new Date(now.getTime() - days * 24 * 60 * 60 * 1000);

describe('retentionCutoff', () => {
  it('按天数向前回推', () => {
    const now = new Date('2026-12-09T00:00:00Z');
    expect(retentionCutoff(now, 90).toISOString()).toBe(
      '2026-09-10T00:00:00.000Z',
    );
  });

  it('0 天表示截止到当前时刻（等价于清空历史）', () => {
    const now = new Date('2026-12-09T00:00:00Z');
    expect(retentionCutoff(now, 0).getTime()).toBe(now.getTime());
  });
});

describe('shouldPurge', () => {
  it('正数启用', () => {
    expect(shouldPurge(90)).toBe(true);
    expect(shouldPurge(1)).toBe(true);
  });

  it('0 与负数关闭（配置成 0 表示不清理，不能误删全部）', () => {
    expect(shouldPurge(0)).toBe(false);
    expect(shouldPurge(-1)).toBe(false);
  });

  it('非数字关闭，避免 NaN 算出 Invalid Date 后乱删', () => {
    expect(shouldPurge(Number.NaN)).toBe(false);
  });
});

describe('LogRetentionService.purge', () => {
  const now = new Date('2026-12-09T00:00:00Z');

  it('只删超过保留期的记录，保留期内的不动', async () => {
    const repo = fakeRepository([
      { id: 1, createdAt: daysAgo(now, 200) },
      { id: 2, createdAt: daysAgo(now, 100) },
      { id: 3, createdAt: daysAgo(now, 10) },
      { id: 4, createdAt: daysAgo(now, 1) },
    ]);
    const removed = await serviceWith(repo).purge({
      retentionDays: 90,
      now,
    });
    expect(removed).toBe(2);
    expect(repo.rows.map((row) => row.id)).toEqual([3, 4]);
  });

  it('分批删除并跑满所有批次', async () => {
    const repo = fakeRepository(
      Array.from({ length: 12 }, (_, i) => ({
        id: i + 1,
        createdAt: daysAgo(now, 200),
      })),
    );
    const removed = await serviceWith(repo).purge({
      retentionDays: 30,
      now,
      batchSize: 5,
      maxRounds: 10,
    });
    expect(removed).toBe(12);
    expect(repo.rows).toHaveLength(0);
  });

  it('达到单轮上限就停下，剩下的留给下一轮（不长时间锁表）', async () => {
    const repo = fakeRepository(
      Array.from({ length: 50 }, (_, i) => ({
        id: i + 1,
        createdAt: daysAgo(now, 200),
      })),
    );
    const removed = await serviceWith(repo).purge({
      retentionDays: 30,
      now,
      batchSize: 5,
      maxRounds: 3,
    });
    // 3 批 × 5 条
    expect(removed).toBe(15);
    expect(repo.rows).toHaveLength(35);
  });

  it('没有过期数据时不执行删除', async () => {
    const repo = fakeRepository([
      { id: 1, createdAt: daysAgo(now, 5) },
      { id: 2, createdAt: daysAgo(now, 1) },
    ]);
    const removed = await serviceWith(repo).purge({
      retentionDays: 90,
      now,
    });
    expect(removed).toBe(0);
    expect(repo.deleted).toHaveLength(0);
  });

  it('retentionDays<=0 直接返回 0，绝不删数据', async () => {
    const repo = fakeRepository([
      { id: 1, createdAt: daysAgo(now, 9999) },
    ]);
    const removed = await serviceWith(repo).purge({
      retentionDays: 0,
      now,
    });
    expect(removed).toBe(0);
    expect(repo.rows).toHaveLength(1);
  });
});
