import type { RequestHandler } from 'express';

/**
 * 公网入口收窄。
 *
 * 背景：临时隧道（`*.trycloudflare.com`）本来只为「让妙手能抓到 /uploads 图片」而开，
 * 但它直连后端 4000，等于把整套 API 和 Swagger 一起挂到了公网。
 * 实测过：公网 `GET /docs` 返回 200，`/api/auth/login` 可直接爆破。
 *
 * 做法：识别「来自公网入口」的请求（按 Host 匹配），只放行白名单前缀，
 * 其余一律 404。内网 / 本机访问不受影响，同事在局域网里照常使用。
 *
 * Host 匹配是唯一可靠信号：隧道域名由 cloudflared 写入 Host，
 * 客户端伪造 Host 也只是把自己关进更严格的限制里，不会因此获得额外权限。
 */
export interface PublicAccessOptions {
  /** 被视为「公网入口」的 Host 模式，支持 `*` 通配，例如 `*.trycloudflare.com` */
  publicHostPatterns: string[];
  /** 公网入口放行的路径前缀；空数组表示全部拒绝 */
  allowedPrefixes: string[];
  /** 命中拒绝时是否记日志（默认记，便于发现异常扫描） */
  logRejected?: boolean;
}

export const DEFAULT_PUBLIC_ALLOWED_PREFIXES = [
  // 妙手抓图必须可公网读
  '/uploads',
  // 插件自动发现后端地址
  '/api/public-config',
  // 采集插件回传（外网办公时同事要用）
  '/api/channels/1688/collections/browser-import',
  '/api/channels/1688/collector/ping',
];

function matchHost(host: string, pattern: string): boolean {
  const h = host.toLowerCase();
  const p = pattern.trim().toLowerCase();
  if (!p) return false;
  if (p === h) return true;
  if (!p.includes('*')) return false;
  // 只支持「前缀 *」和「*.后缀」两种，够覆盖 *.trycloudflare.com 这类场景
  if (p.startsWith('*.')) {
    const suffix = p.slice(1);
    return h.endsWith(suffix) && h.length > suffix.length;
  }
  if (p.endsWith('*')) return h.startsWith(p.slice(0, -1));
  return false;
}

/** 去掉端口，取纯主机名。IPv6 字面量保持原样（不会有隧道用它） */
function hostnameOf(host: string): string {
  const value = String(host ?? '').trim();
  if (!value) return '';
  if (value.startsWith('[')) {
    const end = value.indexOf(']');
    return end > 0 ? value.slice(0, end + 1) : value;
  }
  return value.replace(/:\d+$/, '');
}

export function isPublicEntry(host: string, patterns: string[]): boolean {
  const name = hostnameOf(host);
  if (!name) return false;
  return patterns.some((pattern) => matchHost(name, pattern));
}

export function isPathAllowed(path: string, prefixes: string[]): boolean {
  // 查询串已在 req.path 之外，这里只需比路径本身；统一去掉尾部斜杠避免 /uploads/ 绕过
  const normalized = path.toLowerCase();
  return prefixes.some((prefix) => {
    const p = prefix.toLowerCase();
    if (normalized === p) return true;
    if (normalized.startsWith(p.endsWith('/') ? p : `${p}/`)) return true;
    // 允许 /uploads 与其子路径；同时避免 /uploads-evil 被误放行
    return normalized.startsWith(p) && normalized[p.length] === '/';
  });
}

/**
 * 中间件工厂。
 *
 * 未配置 publicHostPatterns 时直接跳过全部检查（保持旧行为），
 * 这样开发环境和没开隧道的部署不受影响。
 */
export function createPublicAccessMiddleware(
  options: PublicAccessOptions,
  logger?: { warn: (message: string) => void },
): RequestHandler {
  const patterns = (options.publicHostPatterns ?? [])
    .map((item) => item.trim())
    .filter(Boolean);
  const allowed = options.allowedPrefixes ?? [];

  return (req, res, next) => {
    if (patterns.length === 0) return next();

    const host = req.headers.host ?? '';
    if (!isPublicEntry(host, patterns)) return next();

    if (isPathAllowed(req.path ?? '', allowed)) return next();

    if (options.logRejected !== false) {
      logger?.warn(
        `公网入口拒绝访问：${req.method} ${req.path}（Host: ${hostnameOf(host)}）`,
      );
    }
    res.status(404).json({
      statusCode: 404,
      message: 'Not Found',
      success: false,
      timestamp: new Date().toISOString(),
    });
  };
}
