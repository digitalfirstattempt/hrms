import {
  CanActivate,
  ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { AuthService } from './auth.service.js';
import type { SessionUser } from './dto/session-user.response.js';
import { IS_PUBLIC } from './public.decorator.js';
import { SESSION_COOKIE } from './session.js';

export type SessionRequest = Request & { user: SessionUser };

/**
 * Global guard (D-007): every route needs a valid session cookie unless it is `@Public()`.
 * Loads the user from the database on each request and puts it on `request.user`.
 */
@Injectable()
export class SessionGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly auth: AuthService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) return true;

    const request = context.switchToHttp().getRequest<SessionRequest>();
    const token: unknown = request.cookies?.[SESSION_COOKIE];
    const user =
      typeof token === 'string' ? await this.auth.userFromToken(token) : null;
    if (!user) throw new UnauthorizedException('Please sign in.');
    request.user = user;
    return true;
  }
}
