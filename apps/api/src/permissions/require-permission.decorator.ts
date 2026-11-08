import { SetMetadata } from '@nestjs/common';
import type { PermissionAction, PermissionModule } from '@fa/shared';

export const PERMISSION_KEY = 'permission';

export type PermissionPair = {
  module: PermissionModule;
  action: PermissionAction;
};

export type RequiredPermission = PermissionPair & {
  /** Further permissions the caller must hold as well (all of them). */
  also?: PermissionPair[];
};

/**
 * Names the module action a route performs (T-864, D-661). `PermissionGuard` lets the caller through when their
 * effective permission holds: the roles in `PERMISSION_MODULES` plus the Owner's overrides. Use it instead of
 * `@Roles` on the route (never both); the action must be listed for the module in `@fa/shared`.
 * Extra pairs stack: a route that reads one block through another (a secret reveal, a history log) also needs the
 * parent block's `view`, so an Owner block on the parent closes it.
 */
export const RequirePermission = (
  module: PermissionModule,
  action: PermissionAction,
  ...also: PermissionPair[]
) =>
  SetMetadata(PERMISSION_KEY, {
    module,
    action,
    also,
  } satisfies RequiredPermission);
