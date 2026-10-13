import type { Role } from "./roles.js";

/**
 * Roles that schedule a joining date and move it (T-305, D-037): the people who run a team. The web
 * hides the buttons from everyone else; the API refuses them.
 */
export const JOINING_WRITE_ROLES = ["BOSS", "MANAGER", "TL"] as const satisfies readonly Role[];

/** Roles that read joinings: the writers, plus Accounts, who bill from them (T-501). */
export const JOINING_READ_ROLES = [...JOINING_WRITE_ROLES, "ACCOUNTS"] as const satisfies readonly Role[];

export function canScheduleJoining(role: Role): boolean {
  return JOINING_WRITE_ROLES.some((r) => r === role);
}
