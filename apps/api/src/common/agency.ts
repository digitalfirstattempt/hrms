/**
 * Tenant isolation (T-822, F-089, D-600). An agency is a tenant. `users`, `clients`, `vendors` and
 * `candidates` carry `agencyId`; every other business table reaches its agency through one of them, so
 * the data-scope builders (`data-scope.ts`) bind the four roots to the caller's agency and the rest follow.
 */

import { PLATFORM_AGENCY_ID } from '@fa/shared';

/** The agency the migration creates for the existing data. The column default is this id too. It is also the platform agency (T-821, D-670), so the id lives in `@fa/shared`. */
export const BOOTSTRAP_AGENCY_ID = PLATFORM_AGENCY_ID;

/** Anyone with a session: the agency comes from the database row, never from the request. */
export interface AgencyCaller {
  agencyId: string;
}

/** The root rows of the caller's agency. The only tenant filter; builders AND it in. */
export function inAgency(user: AgencyCaller): { agencyId: string } {
  return { agencyId: user.agencyId };
}

/**
 * Platform operator (T-828, D-700): the Owner of the bootstrap agency, the one that runs the product. T-822 has no
 * platform role yet, so the platform side of the support desk (and the Super Admin of T-820 when it lands) uses this
 * single check; a real Super Admin role would replace it in one place.
 */
export function isPlatformOperator(
  user: AgencyCaller & { role: string },
): boolean {
  return user.role === 'BOSS' && user.agencyId === BOOTSTRAP_AGENCY_ID;
}
