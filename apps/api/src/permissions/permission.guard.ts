import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AUDIENCE_KEY } from '../auth/audience.decorator.js';
import { IS_PUBLIC } from '../auth/public.decorator.js';
import type { SessionRequest } from '../auth/session.guard.js';
import { PermissionsService } from './permissions.service.js';
import {
  PERMISSION_KEY,
  type RequiredPermission,
} from './require-permission.decorator.js';

/**
 * Global guard (T-864, D-661), registered after `SessionGuard` and `RolesGuard`. A route with `@RequirePermission`
 * is allowed when the caller's effective permission holds (default roles, then the Owner's role and personal
 * overrides, read fresh from the database so a change applies on the next request); otherwise 403. A route
 * without it is untouched. Data scope is separate and never widened by a grant.
 */
@Injectable()
export class PermissionGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly permissions: PermissionsService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const targets = [context.getHandler(), context.getClass()];
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, targets))
      return true;
    if (this.reflector.getAllAndOverride<string>(AUDIENCE_KEY, targets))
      return true;
    const required = this.reflector.getAllAndOverride<
      RequiredPermission | undefined
    >(PERMISSION_KEY, targets);
    if (!required) return true;

    const { user } = context.switchToHttp().getRequest<SessionRequest>();
    for (const { module, action } of [required, ...(required.also ?? [])]) {
      if (!(await this.permissions.can(user, module, action))) {
        throw new ForbiddenException('You do not have permission to do this.');
      }
    }
    return true;
  }
}
