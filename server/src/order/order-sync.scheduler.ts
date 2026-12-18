import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { runScheduledTick } from '../common/runtime/distributed-lease';
import { OrderService } from './order.service';

/**
 * 订单同步定时任务。
 *
 * 此前「同步订单」只有手动点按钮 —— 订单不会自己进来。
 * 这里按固定间隔拉取：
 * - 复用 runScheduledTick 的集群租约，多实例部署只跑一份；
 * - 间隔由 ORDER_SYNC_INTERVAL_MINUTES 控制，0 或负数关闭（默认 30 分钟）；
 * - 启动后延迟 60 秒首跑，避开启动期的连接与迁移压力；
 * - 失败不抛错（runScheduledTick 已兜住），只记日志。
 */
const DEFAULT_INTERVAL_MINUTES = 30;
/** 单次同步允许的最长耗时，超过后别的实例会接管 */
const LEASE_TTL_MS = 10 * 60 * 1000;

@Injectable()
export class OrderSyncScheduler implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(OrderSyncScheduler.name);
  private timer?: ReturnType<typeof setInterval>;
  private firstRun?: ReturnType<typeof setTimeout>;

  constructor(
    private readonly config: ConfigService,
    private readonly orderService: OrderService,
  ) {}

  private get intervalMinutes(): number {
    const raw = Number(
      this.config.get<string>('ORDER_SYNC_INTERVAL_MINUTES') ?? DEFAULT_INTERVAL_MINUTES,
    );
    return Number.isFinite(raw) ? raw : DEFAULT_INTERVAL_MINUTES;
  }

  onModuleInit(): void {
    const minutes = this.intervalMinutes;
    if (!(minutes > 0)) {
      this.logger.log('订单定时同步已关闭（ORDER_SYNC_INTERVAL_MINUTES<=0）');
      return;
    }
    this.logger.log(`订单定时同步：每 ${minutes} 分钟一次`);
    this.timer = setInterval(
      () => void this.scheduledTick(),
      minutes * 60 * 1000,
    );
    this.timer.unref?.();
    this.firstRun = setTimeout(() => void this.scheduledTick(), 60_000);
    this.firstRun.unref?.();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
    if (this.firstRun) clearTimeout(this.firstRun);
  }

  /**
   * 定时入口。抢不到租约（另一实例在跑）就跳过，不算失败。
   * 没有店铺时 syncOrders 会抛 BadRequest —— 这里吞掉，只记 debug。
   */
  async scheduledTick(): Promise<void> {
    await runScheduledTick('order-sync', LEASE_TTL_MS, async () => {
      const result = await this.orderService.syncOrders({ maxPages: 5, pageSize: 20 });
      this.logger.log(
        `订单定时同步完成：扫描 ${result.scanned}，新增 ${result.created}，更新 ${result.updated}` +
          (result.skipped.length ? `，跳过 ${result.skipped.length}` : ''),
      );
    });
  }
}
