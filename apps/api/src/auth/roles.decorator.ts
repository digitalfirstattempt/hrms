import { SetMetadata } from '@nestjs/common';
import type { Role } from '@fa/shared';

export const ROLES_KEY = 'roles';

/**
 * Limits a route or controller to these roles (`RolesGuard`, D-009). The list is exact:
 * `BOSS` passes only when it is listed, e.g. `@Roles('BOSS', 'MANAGER')`.
 * A method's list replaces its controller's list.
 */
export const Roles = (...roles: Role[]) => SetMetadata(ROLES_KEY, roles);
