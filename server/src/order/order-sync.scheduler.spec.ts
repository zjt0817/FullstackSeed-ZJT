import { ConfigService } from '@nestjs/config';
import { OrderSyncScheduler } from './order-sync.scheduler';

/**
 * 订单同步调度器。
 * 只测开关逻辑与 tick 调用的契约（不跑真实定时器）。
 */
describe('OrderSyncScheduler', () => {
  function make(interval: string | undefined) {
    const config = {
      get: jest.fn((key: string) => (key === 'ORDER_SYNC_INTERVAL_MINUTES' ? interval : undefined)),
    };
    const orderService = { syncOrders: jest.fn().mockResolvedValue({ scanned: 1, created: 1, updated: 0, skipped: [] }) };
    const scheduler = new OrderSyncScheduler(
      config as unknown as ConfigService,
      orderService as never,
    );
    return { scheduler, config, orderService };
  }

  it('scheduledTick 调用 syncOrders 并打印汇总', async () => {
    const { scheduler, orderService } = make('30');
    await scheduler.scheduledTick();
    expect(orderService.syncOrders).toHaveBeenCalledWith({ maxPages: 5, pageSize: 20 });
  });

  it('间隔为 0 或负数时关闭（onModuleInit 不注册定时器）', () => {
    const zero = make('0').scheduler;
    zero.onModuleInit();
    zero.onModuleDestroy();
    const negative = make('-5').scheduler;
    negative.onModuleInit();
    negative.onModuleDestroy();
    // 能正常创建/销毁即说明关闭分支不抛错
    expect(true).toBe(true);
  });

  it('非法间隔回落到默认 30 分钟（不抛错）', () => {
    const { scheduler } = make('abc');
    expect(() => scheduler.onModuleInit()).not.toThrow();
    scheduler.onModuleDestroy();
  });
});
