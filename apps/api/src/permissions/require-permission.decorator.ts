import { SetMetadata } from '@nestjs/common';
import type { PermissionAction, PermissionModule } from '@fa/shared';

export const PERMISSION_KEY = 'permission';

export type RequiredPermission = {
  module: PermissionModule;
  action: PermissionAction;
};

/**
 * Names the module action a route performs (T-864, D-661). `PermissionGuard` lets the caller through when their
 * effective permission holds: the roles in `PERMISSION_MODULES` plus the Owner's overrides. Use it instead of
 * `@Roles` on the route (never both); the action must be listed for the module in `@fa/shared`.
 */
export const RequirePermission = (
  module: PermissionModule,
  action: PermissionAction,
) =>
  SetMetadata(PERMISSION_KEY, { module, action } satisfies RequiredPermission);
