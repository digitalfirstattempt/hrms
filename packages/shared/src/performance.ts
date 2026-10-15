import { MANAGEMENT_ROLES, SCHEDULING_ROLES, type Role } from "./roles.js";

/**
 * Performance (T-405, D-055): monthly targets, the leaderboard and manual rewards. The API counts every number
 * from submissions and the stage log; the web app only shows what it returns.
 */

/** Who sets a recruiter's monthly target and opens the leaderboard: Owner, Manager and Team Lead (inside their scope). */
export const TARGET_WRITE_ROLES = SCHEDULING_ROLES;

export function canSetTargets(role: Role): boolean {
  return TARGET_WRITE_ROLES.some((r) => r === role);
}

/** Who gives a reward: Owner and Manager (inside their scope). Everyone but Accounts reads their own. */
export const REWARD_WRITE_ROLES = MANAGEMENT_ROLES;

export function canGrantRewards(role: Role): boolean {
  return REWARD_WRITE_ROLES.some((r) => r === role);
}

/** Who can be given a reward: Team Leads and Recruiters. Only recruiters are ranked and get targets. */
export const REWARD_RECIPIENT_ROLES = ["TL", "RECRUITER"] as const satisfies readonly Role[];

/** A month is `YYYY-MM`, India time. */
export const PERFORMANCE_MONTH_PATTERN = /^\d{4}-(0[1-9]|1[0-2])$/;

/** The largest monthly target of either kind. 0 means "no target" for that measure. */
export const MAX_MONTHLY_TARGET = 10_000;

export const MAX_REWARD_TITLE = 80;
export const MAX_REWARD_NOTE = 500;
