import {
  HttpException,
  HttpStatus,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcrypt';
import { UsersService } from '../users/users.service';
import { LoginDto } from './dto/login.dto';
import { User } from '../users/entities/user.entity';
import { LoginAttemptGuard } from './login-attempt.guard';

export interface SafeUser {
  id: number;
  username: string;
  nickname: string;
  isAdmin: boolean;
  roles: string[];
  permissions: string[];
}

/**
 * 密码不匹配时用的假哈希。
 *
 * 用户名不存在就直接 return 的话，「用户不存在」比「密码错误」快一个 bcrypt 的量级，
 * 攻击者靠响应时间就能枚举出哪些账号真实存在。这里对不存在的用户也跑一次 compare，
 * 把两条路径的耗时拉平。
 */
const DUMMY_HASH = '$2b$10$N9qo8uLOickgx2ZMRZoMyeIjZAgcfl7p92ldGxad68LJZdL17lhWy';

@Injectable()
export class AuthService {
  constructor(
    private readonly usersService: UsersService,
    private readonly jwtService: JwtService,
    private readonly loginAttempts: LoginAttemptGuard,
  ) {}

  /**
   * 扁平化用户的角色编码与完整权限编码（去重）。
   * 完整权限来自 roles.permissionCodes，格式为 Menu.action / Module.action。
   */
  private flattenRbac(user: User): {
    roles: string[];
    permissions: string[];
  } {
    const roles = (user.roles ?? []).map((role) => role.code);
    const permissions = Array.from(
      new Set((user.roles ?? []).flatMap((role) => role.permissionCodes ?? [])),
    );
    return { roles, permissions };
  }

  /**
   * 登录：先过防爆破闸门，再校验用户名密码，最后签发携带 roles/permissions 的 access_token。
   *
   * `ip` 由控制器传入（已按 trust proxy 解析），只用于限流标识。
   */
  async login(loginDto: LoginDto, ip?: string | null) {
    const preCheck = await this.loginAttempts.checkAllowed(
      loginDto.username,
      ip,
    );
    if (!preCheck.allowed) {
      throw new HttpException(
        {
          statusCode: HttpStatus.TOO_MANY_REQUESTS,
          message: preCheck.message ?? '登录尝试过于频繁，请稍后再试',
          retryAfterSeconds: preCheck.retryAfterSeconds,
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    const user = await this.usersService.findOneByUsername(loginDto.username);
    if (!user) {
      // 对不存在的账号也跑一次 bcrypt，抹平响应时间差，避免账号枚举
      await bcrypt.compare(loginDto.password, DUMMY_HASH);
      await this.loginAttempts.recordFailure(loginDto.username, ip);
      throw new UnauthorizedException('用户名或密码错误');
    }
    if (user.isActive === false) {
      await this.loginAttempts.recordFailure(loginDto.username, ip);
      throw new UnauthorizedException('账号已被禁用');
    }
    const matched = await bcrypt.compare(loginDto.password, user.password);
    if (!matched) {
      await this.loginAttempts.recordFailure(loginDto.username, ip);
      throw new UnauthorizedException('用户名或密码错误');
    }

    await this.loginAttempts.recordSuccess(loginDto.username);

    const { roles, permissions } = this.flattenRbac(user);
    const isAdmin = !!user.isAdmin;
    const safeUser: SafeUser = {
      id: user.id,
      username: user.username,
      nickname: user.nickname,
      isAdmin,
      roles,
      permissions,
    };
    const access_token = this.jwtService.sign({
      sub: user.id,
      username: user.username,
      isAdmin,
      roles,
      permissions,
    });

    return { access_token, user: safeUser };
  }

  /**
   * 获取当前用户信息（含 roles/permissions）
   */
  async getProfile(userId: number): Promise<SafeUser> {
    const user = await this.usersService.findOneById(userId);
    if (!user) {
      throw new UnauthorizedException('用户不存在');
    }
    if (user.isActive === false) {
      throw new UnauthorizedException('账号已被禁用');
    }
    const { roles, permissions } = this.flattenRbac(user);
    return {
      id: user.id,
      username: user.username,
      nickname: user.nickname,
      isAdmin: !!user.isAdmin,
      roles,
      permissions,
    };
  }
}
