import type { Request, Response } from 'express';
import {
  createPublicAccessMiddleware,
  isPathAllowed,
  isPublicEntry,
} from './public-access.middleware';

const runMiddleware = (
  middleware: ReturnType<typeof createPublicAccessMiddleware>,
  req: Partial<Request>,
) =>
  new Promise<{ status: number; body: unknown; next: boolean }>((resolve) => {
    const res = {
      statusCode: 200,
      status(code: number) {
        this.statusCode = code;
        return this;
      },
      json(payload: unknown) {
        resolve({ status: this.statusCode, body: payload, next: false });
        return this;
      },
    } as unknown as Response;
    middleware(req as Request, res, () => {
      resolve({ status: 0, body: null, next: true });
    });
  });

describe('isPublicEntry', () => {
  it('匹配 trycloudflare 通配域名', () => {
    expect(isPublicEntry('abc-def.trycloudflare.com', ['*.trycloudflare.com'])).toBe(true);
    expect(isPublicEntry('abc.trycloudflare.com:443', ['*.trycloudflare.com'])).toBe(true);
  });

  it('局域网地址与 localhost 不算公网', () => {
    const patterns = ['*.trycloudflare.com'];
    expect(isPublicEntry('192.168.1.230:4000', patterns)).toBe(false);
    expect(isPublicEntry('localhost:4000', patterns)).toBe(false);
    expect(isPublicEntry('127.0.0.1:5173', patterns)).toBe(false);
  });

  it('通配符不能跨后缀误命中', () => {
    // evil-trycloudflare.com 不该被 *.trycloudflare.com 命中
    expect(isPublicEntry('evil-trycloudflare.com', ['*.trycloudflare.com'])).toBe(false);
    // 后缀相同但多级也不命中（只要求以 . 开头）
    expect(isPublicEntry('a.b.trycloudflare.com', ['*.trycloudflare.com'])).toBe(true);
  });

  it('没有模式时不启用', () => {
    expect(isPublicEntry('abc.trycloudflare.com', [])).toBe(false);
  });
});

describe('isPathAllowed', () => {
  const prefixes = ['/uploads', '/api/public-config'];

  it('精确匹配与前缀匹配都放行', () => {
    expect(isPathAllowed('/uploads', prefixes)).toBe(true);
    expect(isPathAllowed('/uploads/2026/a.png', prefixes)).toBe(true);
    expect(isPathAllowed('/api/public-config', prefixes)).toBe(true);
  });

  it('相似前缀不被误放行（关键：/uploads-evil 不是 /uploads 的子路径）', () => {
    expect(isPathAllowed('/uploads-evil', prefixes)).toBe(false);
    expect(isPathAllowed('/uploadsx/a.png', prefixes)).toBe(false);
    expect(isPathAllowed('/api/public-config-private', prefixes)).toBe(false);
  });

  it('大小写与尾斜杠不能绕过', () => {
    expect(isPathAllowed('/UPLOADS/a.png', prefixes)).toBe(true);
    expect(isPathAllowed('/uploads/', prefixes)).toBe(true);
  });

  it('管理接口一律拒绝', () => {
    expect(isPathAllowed('/api/auth/login', prefixes)).toBe(false);
    expect(isPathAllowed('/api/users', prefixes)).toBe(false);
    expect(isPathAllowed('/docs', prefixes)).toBe(false);
    expect(isPathAllowed('/api-storage-config', prefixes)).toBe(false);
  });
});

describe('createPublicAccessMiddleware', () => {
  it('未配置公网 Host 时全部放行（保持旧行为）', async () => {
    const mw = createPublicAccessMiddleware({
      publicHostPatterns: [],
      allowedPrefixes: [],
    });
    const result = await runMiddleware(mw, {
      headers: { host: 'abc.trycloudflare.com' },
      method: 'GET',
      path: '/docs',
    });
    expect(result.next).toBe(true);
  });

  it('公网访问白名单路径放行', async () => {
    const mw = createPublicAccessMiddleware({
      publicHostPatterns: ['*.trycloudflare.com'],
      allowedPrefixes: ['/uploads', '/api/public-config'],
    });
    const result = await runMiddleware(mw, {
      headers: { host: 'abc.trycloudflare.com' },
      method: 'GET',
      path: '/uploads/2026/a.png',
    });
    expect(result.next).toBe(true);
  });

  it('公网访问 Swagger 被 404', async () => {
    const mw = createPublicAccessMiddleware({
      publicHostPatterns: ['*.trycloudflare.com'],
      allowedPrefixes: ['/uploads'],
    });
    const result = await runMiddleware(mw, {
      headers: { host: 'abc.trycloudflare.com' },
      method: 'GET',
      path: '/docs',
    });
    expect(result.next).toBe(false);
    expect(result.status).toBe(404);
  });

  it('公网访问登录接口被 404', async () => {
    const mw = createPublicAccessMiddleware({
      publicHostPatterns: ['*.trycloudflare.com'],
      allowedPrefixes: ['/uploads'],
    });
    const result = await runMiddleware(mw, {
      headers: { host: 'abc.trycloudflare.com' },
      method: 'POST',
      path: '/api/auth/login',
    });
    expect(result.status).toBe(404);
  });

  it('内网访问不受限制', async () => {
    const mw = createPublicAccessMiddleware({
      publicHostPatterns: ['*.trycloudflare.com'],
      allowedPrefixes: ['/uploads'],
    });
    const result = await runMiddleware(mw, {
      headers: { host: '192.168.1.230:5173' },
      method: 'GET',
      path: '/docs',
    });
    expect(result.next).toBe(true);
  });

  it('拒绝会记日志，且日志里带路径便于排查扫描', async () => {
    const messages: string[] = [];
    const mw = createPublicAccessMiddleware(
      {
        publicHostPatterns: ['*.trycloudflare.com'],
        allowedPrefixes: [],
      },
      { warn: (m) => messages.push(m) },
    );
    await runMiddleware(mw, {
      headers: { host: 'abc.trycloudflare.com' },
      method: 'GET',
      path: '/api/users',
    });
    expect(messages).toHaveLength(1);
    expect(messages[0]).toContain('/api/users');
  });

  it('logRejected=false 时不刷日志（大量扫描场景）', async () => {
    const messages: string[] = [];
    const mw = createPublicAccessMiddleware(
      {
        publicHostPatterns: ['*.trycloudflare.com'],
        allowedPrefixes: [],
        logRejected: false,
      },
      { warn: (m) => messages.push(m) },
    );
    await runMiddleware(mw, {
      headers: { host: 'abc.trycloudflare.com' },
      method: 'GET',
      path: '/api/users',
    });
    expect(messages).toHaveLength(0);
  });
});
