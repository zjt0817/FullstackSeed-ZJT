import { Controller, Post, Get, Body, Req } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth, ApiHeader } from '@nestjs/swagger';
import type { Request } from 'express';
import { AuthService } from './auth.service';
import { LoginDto } from './dto/login.dto';
import { Public } from '../common/decorators/public.decorator';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import type { AuthUser } from '../common/decorators/current-user.decorator';

@ApiTags('Auth')
@Controller('auth')
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  /**
   * 取客户端来源 IP。
   *
   * 只在 `main.ts` 里开启了 trust proxy 时，`req.ip` 才会是反向代理透传的真实来源；
   * 否则它就是直连地址。限流只依赖这个值，不把它当作权限判断依据。
   */
  private clientIp(req: Request): string | null {
    return req.ip ?? req.socket?.remoteAddress ?? null;
  }

  @Public()
  @Post('login')
  @ApiOperation({ summary: '用户登录' })
  @ApiHeader({
    name: 'X-Forwarded-For',
    required: false,
    description: '由反向代理写入，用于登录限流；直连时无需提供',
  })
  login(@Body() loginDto: LoginDto, @Req() req: Request) {
    return this.authService.login(loginDto, this.clientIp(req));
  }

  @ApiBearerAuth()
  @Get('profile')
  @ApiOperation({ summary: '获取当前用户信息' })
  getProfile(@CurrentUser() user: AuthUser) {
    return this.authService.getProfile(user.userId);
  }
}
