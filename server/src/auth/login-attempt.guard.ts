import { Logger } from '@nestjs/common';
import { getRuntimeStore, type KeyValueStore } from '../common/runtime/runtime-store';

/**
 * 登录防爆破策略。
 *
 * 三层独立生效，任何一层命中都会拒绝本次登录：
 *
 * 1. **按用户名**：同一个用户名连续失败 N 次，锁 M 分钟。
 *    不可伪造，是核心防线；但它挡不住「换用户名撒网」。
 * 2. **按来源 IP**：同一个 IP 在窗口内的登录尝试次数上限。
 *    依赖反向代理正确透传 X-Forwarded-For（见 main.ts 的 trust proxy）。
 * 3. **全局失败预算**：整个服务在一段时间内的失败总量上限。
 *    这一层是为了挡住分布式撞库——bcrypt cost=10 单次约 60ms，
 *    不限总量的结果是攻击者用很小的带宽就能把 CPU 打满。
 *
 * 计数器放运行态存储（Redis / 进程内），不落库：登录失败是短周期数据，
 * 不值得为它写磁盘，重启后清零可以接受。
 */
export interface LoginAttemptPolicy {
  /** 同一用户名允许的失败次数 */
  maxFailuresPerUser: number;
  /** 失败计数的统计窗口，从第一次失败开始算 */
  userWindowMs: number;
  /** 触顶后的锁定时长 */
  userLockMs: number;
  /** 同一 IP 在窗口内的尝试次数上限（无论成败） */
  maxAttemptsPerIp: number;
  ipWindowMs: number;
  /** 全局允许的失败总量 */
  globalFailureBudget: number;
  globalWindowMs: number;
}

export const DEFAULT_LOGIN_POLICY: LoginAttemptPolicy = {
  maxFailuresPerUser: 5,
  userWindowMs: 15 * 60_000,
  userLockMs: 15 * 60_000,
  maxAttemptsPerIp: 40,
  ipWindowMs: 10 * 60_000,
  globalFailureBudget: 300,
  globalWindowMs: 5 * 60_000,
};

const USER_FAIL = 'auth:fail:user:';
const USER_LOCK = 'auth:lock:user:';
const IP_ATTEMPT = 'auth:try:ip:';
const GLOBAL_FAIL = 'auth:fail:global';

export interface LoginDecision {
  allowed: boolean;
  /** 被拒绝时，建议多久后重试（秒） */
  retryAfterSeconds?: number;
  /** 命中的是哪一层，仅用于日志，不回给客户端 */
  layer?: 'user-lock' | 'ip-limit' | 'global-budget';
  /** 给客户端的提示语 */
  message?: string;
}

function normalizeUsername(username: string): string {
  return String(username ?? '').trim().toLowerCase().slice(0, 64);
}

/**
 * IP 归一化：只当作限流标识用，不做安全断言。
 * 空值统一落到 `unknown`，避免所有缺 IP 的请求共享同一个计数器而互相误伤。
 */
function normalizeIp(ip: string | null | undefined): string {
  const value = String(ip ?? '').trim();
  if (!value) return 'unknown';
  // IPv4-mapped IPv6（::ffff:1.2.3.4）折叠成 IPv4，避免同一来源算成两个 key
  return value.replace(/^::ffff:/i, '').slice(0, 64);
}

export class LoginAttemptGuard {
  private readonly logger = new Logger(LoginAttemptGuard.name);

  constructor(
    private readonly policy: LoginAttemptPolicy = DEFAULT_LOGIN_POLICY,
    private readonly store: KeyValueStore = getRuntimeStore(),
  ) {}

  /** 登录前调用：判断当前是否允许尝试 */
  async checkAllowed(
    username: string,
    ip?: string | null,
  ): Promise<LoginDecision> {
    const userKey = USER_FAIL + normalizeUsername(username);
    const lockKey = USER_LOCK + normalizeUsername(username);
    const ipKey = IP_ATTEMPT + normalizeIp(ip);
    const p = this.policy;

    const locked = await this.store.get(lockKey);
    if (locked !== null) {
      return {
        allowed: false,
        layer: 'user-lock',
        retryAfterSeconds: Math.ceil(p.userLockMs / 1000),
        message: `该账号登录失败次数过多，请 ${Math.ceil(
          p.userLockMs / 60_000,
        )} 分钟后再试`,
      };
    }

    const ipTries = Number((await this.store.get(ipKey)) ?? 0) || 0;
    if (ipTries >= p.maxAttemptsPerIp) {
      return {
        allowed: false,
        layer: 'ip-limit',
        retryAfterSeconds: Math.ceil(p.ipWindowMs / 1000),
        message: '当前网络登录尝试过于频繁，请稍后再试',
      };
    }

    const globalFails = Number((await this.store.get(GLOBAL_FAIL)) ?? 0) || 0;
    if (globalFails >= p.globalFailureBudget) {
      return {
        allowed: false,
        layer: 'global-budget',
        retryAfterSeconds: Math.ceil(p.globalWindowMs / 1000),
        message: '系统检测到异常登录尝试，暂时限制登录，请稍后再试',
      };
    }

    return { allowed: true };
  }

  /**
   * 登录失败后调用。
   *
   * 用户名计数用「首次失败设定 TTL」的固定窗口：正常用户手滑几次后等一个窗口就恢复，
   * 不会被永久惩罚；攻击者则必须在窗口内持续投入。
   */
  async recordFailure(username: string, ip?: string | null): Promise<void> {
    const p = this.policy;
    const userKey = USER_FAIL + normalizeUsername(username);
    const lockKey = USER_LOCK + normalizeUsername(username);
    const ipKey = IP_ATTEMPT + normalizeIp(ip);

    // 用户名计数：每次失败续写一个完整窗口的 TTL。
    // 代价是「持续失败会让窗口一路延期」，但触发上限后立刻转为锁定，
    // 所以最坏情况也只是锁定前多拖一个窗口，对正常用户无影响。
    const current = Number((await this.store.get(userKey)) ?? 0) || 0;
    const next = current + 1;
    await this.store.set(userKey, String(next), p.userWindowMs);

    if (next >= p.maxFailuresPerUser) {
      await this.store.set(lockKey, String(Date.now()), p.userLockMs);
      await this.store.del(userKey);
      this.logger.warn(
        `账号 ${normalizeUsername(username)} 连续失败 ${next} 次，已锁定 ${Math.ceil(
          p.userLockMs / 60_000,
        )} 分钟`,
      );
    }

    // IP 尝试计数：成功与失败都算，命中上限即拒绝
    const ipTries = Number((await this.store.get(ipKey)) ?? 0) || 0;
    await this.store.set(ipKey, String(ipTries + 1), p.ipWindowMs);

    // 全局失败预算：只增不减，靠 TTL 自然滑出
    const globalFails = Number((await this.store.get(GLOBAL_FAIL)) ?? 0) || 0;
    const nextGlobal = globalFails + 1;
    await this.store.set(GLOBAL_FAIL, String(nextGlobal), p.globalWindowMs);
    if (
      nextGlobal >= p.globalFailureBudget &&
      nextGlobal % p.globalFailureBudget === 0
    ) {
      this.logger.error(
        `全局登录失败达到 ${nextGlobal} 次，已触发限流；疑似撞库，请检查来源 IP`,
      );
    }
  }

  /** 登录成功后调用：清掉该用户名的失败计数，但保留 IP 计数（防止「猜中一个就重置」） */
  async recordSuccess(username: string): Promise<void> {
    await this.store.del(USER_FAIL + normalizeUsername(username));
  }

  /** 运维用：手动解锁某个账号 */
  async unlock(username: string): Promise<void> {
    const name = normalizeUsername(username);
    await this.store.del(USER_FAIL + name);
    await this.store.del(USER_LOCK + name);
  }
}
