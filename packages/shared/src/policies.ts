import { MANAGEMENT_ROLES, type Role } from "./roles.js";

/** Longest title and body of a company policy (T-775, D-102). Text only: there are no attachments. */
export const POLICY_TITLE_MAX = 120;
export const POLICY_BODY_MAX = 20000;

/**
 * Roles that publish, revise and archive policies, and see who has not acknowledged the current
 * version (T-775, D-102): the Owner and Managers. Everyone else reads and acknowledges.
 */
export const POLICY_MANAGING_ROLES = MANAGEMENT_ROLES;

export function canManagePolicies(role: Role): role is (typeof POLICY_MANAGING_ROLES)[number] {
  return POLICY_MANAGING_ROLES.some((r) => r === role);
}
