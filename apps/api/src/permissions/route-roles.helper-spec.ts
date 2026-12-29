import {
  ROLES,
  defaultPermissionRoles,
  type PermissionAction,
  type PermissionModule,
  type Role,
} from '@fa/shared';
import { ROLES_KEY } from '../auth/roles.decorator.js';
import {
  PERMISSION_KEY,
  type RequiredPermission,
} from './require-permission.decorator.js';

const holders = (p: { module: PermissionModule; action: PermissionAction }) =>
  defaultPermissionRoles(p.module, p.action);

/**
 * The roles that may call a handler while the Owner has set no override (T-2135): the defaults of its
 * `@RequirePermission` pairs, else its own `@Roles`, else the controller's; undefined = any session.
 */
export function rolesWithNoOverride(
  controller: object,
  handler: object,
): readonly Role[] | undefined {
  const required = Reflect.getMetadata(PERMISSION_KEY, handler) as
    RequiredPermission | undefined;
  if (required) {
    const pairs = [required, ...(required.also ?? [])];
    return ROLES.filter((r) => pairs.every((p) => holders(p).includes(r)));
  }
  return (Reflect.getMetadata(ROLES_KEY, handler) ??
    Reflect.getMetadata(ROLES_KEY, controller)) as readonly Role[] | undefined;
}
