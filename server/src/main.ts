import { NestFactory } from '@nestjs/core';
import { Logger, ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { SwaggerModule, DocumentBuilder } from '@nestjs/swagger';
import express from 'express';
import helmet from 'helmet';
import { join } from 'node:path';
import { AppModule } from './app.module';
import { TransformInterceptor } from './common/interceptors/transform.interceptor';
import { HttpExceptionFilter } from './common/filters/http-exception.filter';
import { requestContext } from './common/middleware/request-context.middleware';
import { createPublicAccessMiddleware } from './common/middleware/public-access.middleware';
import { initializeApplication } from './common/application-lifecycle';

/** 逗号分隔字符串 → 去空数组 */
function splitList(value: string | undefined): string[] {
  return (value ?? '')
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
}

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  await initializeApplication(app, async () => {
    const configService = app.get(ConfigService);
    const bootLogger = new Logger('Bootstrap');

    // 请求编号：错误响应与日志共用同一个 requestId，便于定位
    app.use(requestContext);

    // 安全
    app.use(helmet());

    /**
     * 反向代理下取真实来源 IP。
     *
     * 只信任一跳（loopback）：本机 vite preview 和 cloudflared 都在本机，
     * 两跳都算内网。设成 `true` 会让客户端伪造 X-Forwarded-For 直接把登录限流绕过去，
     * 所以这里必须限定跳数，不能图省事写 true。
     */
    const httpAdapter = app.getHttpAdapter();
    const expressInstance = httpAdapter.getInstance?.() as express.Application;
    expressInstance?.set?.('trust proxy', 'loopback');

    const corsOrigin = configService.get<string>('CORS_ORIGIN', '*');
    app.enableCors({
      origin:
        corsOrigin === '*'
          ? true
          : corsOrigin
              .split(',')
              .map((item) => item.trim())
              .filter(Boolean),
    });

    /**
     * 公网入口收窄：临时隧道会直连整个后端，只放行必需路径。
     *
     * 必须在挂载 static 与全局前缀之前注册，否则拦截顺序不对 ——
     * 这里用 `app.use` 走 express 层，早于 Nest 路由解析。
     */
    const publicHosts = splitList(
      configService.get<string>('PUBLIC_ENTRY_HOSTS', ''),
    );
    const publicPrefixes = splitList(
      configService.get<string>('PUBLIC_ENTRY_ALLOWED_PREFIXES', ''),
    );
    if (publicHosts.length) {
      app.use(
        createPublicAccessMiddleware(
          {
            publicHostPatterns: publicHosts,
            allowedPrefixes: publicPrefixes,
          },
          bootLogger,
        ),
      );
      bootLogger.log(
        `公网入口收窄已启用：Host ${publicHosts.join(' | ')} 仅放行 ${
          publicPrefixes.join(' | ') || '(无)'
        }`,
      );
    }

    // 全局 API 前缀
    app.setGlobalPrefix('api');

    // 上传文件静态访问地址。上传接口返回完整 URL，业务表只保存可直接预览/下载的地址。
    // helmet 默认给静态资源加 `Cross-Origin-Resource-Policy: same-origin`，
    // 页面在 localhost、图走公网隧道域名时浏览器会直接拦掉（表现就是"图片加载失败"），
    // 这里对 /uploads 放开到 cross-origin——图片本来就是给外部平台抓的，不涉及用户数据。
    app.use(
      '/uploads',
      express.static(join(process.cwd(), 'uploads'), {
        setHeaders: (res) => {
          res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
        },
      }),
    );

    // 全局校验管道
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        transform: true,
      }),
    );

    // 全局响应拦截器（统一成功结构）与异常过滤器（统一错误结构）
    app.useGlobalInterceptors(new TransformInterceptor());
    app.useGlobalFilters(new HttpExceptionFilter());

    /**
     * Swagger：生产环境默认关闭。
     *
     * 开着就等于把「所有接口 + 参数 + 权限码」整份结构对外公开，
     * 对内网开发有用，对公网是纯负担。
     */
    const swaggerEnabled =
      configService.get<string>('SWAGGER_ENABLED', 'true') === 'true';
    const port = configService.get<number>('PORT', 4000);

    if (swaggerEnabled) {
      const config = new DocumentBuilder()
        .setTitle('FullstackSeed API')
        .setDescription('FullstackSeed 后端接口文档')
        .setVersion('1.0')
        .addBearerAuth()
        .build();
      const document = SwaggerModule.createDocument(app, config);
      SwaggerModule.setup('docs', app, document);
    }

    await app.listen(port);
    console.log(`Application is running on: ${await app.getUrl()}`);
    if (swaggerEnabled) {
      console.log(
        `Swagger documentation available at: ${await app.getUrl()}/docs`,
      );
    } else {
      console.log('Swagger 已关闭（SWAGGER_ENABLED=false）');
    }
  });
}
void bootstrap().catch((error: unknown) => {
  Logger.error(
    `应用启动失败：${error instanceof Error ? error.message : String(error)}`,
    error instanceof Error ? error.stack : undefined,
    'Bootstrap',
  );
  process.exitCode = 1;
});
