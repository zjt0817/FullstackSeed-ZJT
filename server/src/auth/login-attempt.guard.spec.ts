import { MemoryKeyValueStore } from '../common/runtime/key-value.store';
import {
  DEFAULT_LOGIN_POLICY,
  LoginAttemptGuard,
  type LoginAttemptPolicy,
} from './login-attempt.guard';

const newStore = () => new MemoryKeyValueStore({ sweepIntervalMs: 0 });

/** 收紧到可在一两个用例里跑完的窗口，避免测试依赖真实时钟 */
const tightPolicy: LoginAttemptPolicy = {
  maxFailuresPerUser: 3,
  userWindowMs: 60_000,
  userLockMs: 60_000,
  maxAttemptsPerIp: 5,
  ipWindowMs: 60_000,
  globalFailureBudget: 10,
  globalWindowMs: 60_000,
};

describe('LoginAttemptGuard', () => {
  describe('按用户名锁定', () => {
    it('未达上限时放行，达到上限后拒绝', async () => {
      const guard = new LoginAttemptGuard(tightPolicy, newStore());

      expect((await guard.checkAllowed('admin', '1.1.1.1')).allowed).toBe(true);
      await guard.recordFailure('admin', '1.1.1.1');
      await guard.recordFailure('admin', '1.1.1.1');
      // 第三次失败触发锁定
      await guard.recordFailure('admin', '1.1.1.1');

      const decision = await guard.checkAllowed('admin', '1.1.1.1');
      expect(decision.allowed).toBe(false);
      expect(decision.layer).toBe('user-lock');
      expect(decision.retryAfterSeconds).toBeGreaterThan(0);
    });

    it('登录成功清掉失败计数，不会累积到锁定', async () => {
      const guard = new LoginAttemptGuard(tightPolicy, newStore());

      await guard.recordFailure('admin', '1.1.1.1');
      await guard.recordFailure('admin', '1.1.1.1');
      await guard.recordSuccess('admin');

      expect((await guard.checkAllowed('admin', '1.1.1.1')).allowed).toBe(true);
      await guard.recordFailure('admin', '1.1.1.1');
      // 计数已清零，这一次只是第 1 次失败
      expect((await guard.checkAllowed('admin', '1.1.1.1')).allowed).toBe(true);
    });

    it('用户名大小写与空白归一，不能靠变体绕过', async () => {
      const guard = new LoginAttemptGuard(tightPolicy, newStore());
      await guard.recordFailure('Admin', '1.1.1.1');
      await guard.recordFailure('ADMIN ', '1.1.1.1');
      await guard.recordFailure(' admin', '1.1.1.1');

      expect((await guard.checkAllowed('aDmIn', '1.1.1.1')).allowed).toBe(false);
    });

    it('锁定只影响该用户名，不牵连别人', async () => {
      const guard = new LoginAttemptGuard(tightPolicy, newStore());
      for (let i = 0; i < 3; i += 1) {
        await guard.recordFailure('victim', '1.1.1.1');
      }
      expect((await guard.checkAllowed('victim', '1.1.1.1')).allowed).toBe(
        false,
      );
      expect((await guard.checkAllowed('other', '1.1.1.1')).allowed).toBe(true);
    });

    it('unlock 可以立刻解除锁定（运维用）', async () => {
      const guard = new LoginAttemptGuard(tightPolicy, newStore());
      for (let i = 0; i < 3; i += 1) {
        await guard.recordFailure('admin', '1.1.1.1');
      }
      expect((await guard.checkAllowed('admin', '1.1.1.1')).allowed).toBe(
        false,
      );
      await guard.unlock('admin');
      expect((await guard.checkAllowed('admin', '1.1.1.1')).allowed).toBe(true);
    });
  });

  describe('按来源 IP 限制', () => {
    it('同一 IP 尝试次数到上限后拒绝，换用户名也不行', async () => {
      const guard = new LoginAttemptGuard(tightPolicy, newStore());
      // 每次都用不同用户名，绕开用户名锁定，只考 IP 层
      for (let i = 0; i < 5; i += 1) {
        await guard.recordFailure(`user${i}`, '9.9.9.9');
      }
      const decision = await guard.checkAllowed('brand-new-user', '9.9.9.9');
      expect(decision.allowed).toBe(false);
      expect(decision.layer).toBe('ip-limit');
    });

    it('不同 IP 互不影响', async () => {
      const guard = new LoginAttemptGuard(tightPolicy, newStore());
      for (let i = 0; i < 5; i += 1) {
        await guard.recordFailure(`user${i}`, '9.9.9.9');
      }
      expect((await guard.checkAllowed('user0', '8.8.8.8')).allowed).toBe(true);
    });

    it('IPv4-mapped IPv6 与 IPv4 算同一个来源', async () => {
      const guard = new LoginAttemptGuard(tightPolicy, newStore());
      for (let i = 0; i < 4; i += 1) {
        await guard.recordFailure(`user${i}`, '9.9.9.9');
      }
      // 换 ::ffff: 前缀不应该变成新来源
      await guard.recordFailure('user4', '::ffff:9.9.9.9');
      expect((await guard.checkAllowed('x', '9.9.9.9')).allowed).toBe(false);
    });

    it('缺失 IP 时归到 unknown，不阻塞正常登录', async () => {
      const guard = new LoginAttemptGuard(
        { ...tightPolicy, maxAttemptsPerIp: 100 },
        newStore(),
      );
      expect((await guard.checkAllowed('admin', null)).allowed).toBe(true);
      await guard.recordFailure('admin', undefined);
      expect((await guard.checkAllowed('admin', '')).allowed).toBe(true);
    });
  });

  describe('全局失败预算', () => {
    it('分布式撞库达到总量上限后整体拒绝', async () => {
      const guard = new LoginAttemptGuard(
        { ...tightPolicy, maxAttemptsPerIp: 1000 },
        newStore(),
      );
      // 每次换 IP 换用户名，模拟分布式撞库
      for (let i = 0; i < tightPolicy.globalFailureBudget; i += 1) {
        await guard.recordFailure(`u${i}`, `10.0.0.${i % 250}`);
      }
      const decision = await guard.checkAllowed('anyone', '10.9.9.9');
      expect(decision.allowed).toBe(false);
      expect(decision.layer).toBe('global-budget');
    });
  });

  describe('默认策略', () => {
    it('默认阈值存在且合理（不是 0 或无穷大）', () => {
      expect(DEFAULT_LOGIN_POLICY.maxFailuresPerUser).toBeGreaterThan(1);
      expect(DEFAULT_LOGIN_POLICY.maxFailuresPerUser).toBeLessThanOrEqual(10);
      expect(DEFAULT_LOGIN_POLICY.userLockMs).toBeGreaterThan(0);
      expect(DEFAULT_LOGIN_POLICY.globalFailureBudget).toBeGreaterThan(0);
    });
  });
});
