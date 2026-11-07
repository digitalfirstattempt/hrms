import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Role } from '@fa/shared';
import { AUDIENCE_KEY } from './audience.decorator.js';
import { PERMISSION_KEY } from '../permissions/require-permission.decorator.js';
import { IS_PUBLIC } from './public.decorator.js';
import { ROLES_KEY } from './roles.decorator.js';
import type { SessionRequest } from './session.guard.js';

/**
 * Global guard (D-010), registered after `SessionGuard`, so `request.user` is set.
 * A route with `@Roles(...)` lets only the listed roles through; others get 403.
 * Routes without `@Roles` only need a session. Data scope is separate: `src/common/data-scope.ts`.
 */
@Injectable()
export class RolesGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const targets = [context.getHandler(), context.getClass()];
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, targets)) {
      return true;
    }
    // A vendor-portal route has no staff user and no roles (T-701, D-040): its principal is the vendor.
    if (this.reflector.getAllAndOverride<string>(AUDIENCE_KEY, targets)) {
      return true;
    }
    // A route with @RequirePermission is decided by PermissionGuard alone (T-864, D-661), even under a controller-level @Roles.
    if (this.reflector.getAllAndOverride<unknown>(PERMISSION_KEY, targets)) {
      return true;
    }
    const roles = this.reflector.getAllAndOverride<Role[] | undefined>(
      ROLES_KEY,
      targets,
    );
    if (!roles) return true;

    const { user } = context.switchToHttp().getRequest<SessionRequest>();
    if (!roles.includes(user.role)) {
      throw new ForbiddenException('You do not have permission to do this.');
    }
    return true;
  }
}
