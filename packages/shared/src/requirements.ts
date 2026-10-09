import type { Role } from "./roles.js";

/** Requirement (job opening) status. The API's Prisma enum `RequirementStatus` uses this list. */
export const REQUIREMENT_STATUSES = ["OPEN", "ON_HOLD", "CLOSED"] as const;
export type RequirementStatus = (typeof REQUIREMENT_STATUSES)[number];

export const REQUIREMENT_STATUS_LABEL: Record<RequirementStatus, string> = {
  OPEN: "Open",
  ON_HOLD: "On hold",
  CLOSED: "Closed",
};

/** How urgent a requirement is (T-206). The API's Prisma enum `RequirementPriority` uses this list. */
export const REQUIREMENT_PRIORITIES = ["LOW", "MEDIUM", "HIGH"] as const;
export type RequirementPriority = (typeof REQUIREMENT_PRIORITIES)[number];

export const REQUIREMENT_PRIORITY_LABEL: Record<RequirementPriority, string> = {
  LOW: "Low",
  MEDIUM: "Medium",
  HIGH: "High",
};

/**
 * Roles that see a requirement's own fee, `feePaise` (T-206, D-020). The API leaves the key out
 * of every requirement response for any other role (a Recruiter). Who may set it follows the
 * requirement write routes (Owner, Manager).
 */
export const REQUIREMENT_FEE_ROLES = ["BOSS", "MANAGER", "TL"] as const satisfies readonly Role[];

export function canSeeRequirementFee(role: Role): boolean {
  return REQUIREMENT_FEE_ROLES.some((r) => r === role);
}
