import { OWNER_ROLE, type Role } from "./roles.js";

/**
 * How many answers a poll on an announcement offers (T-413, D-026). The API validates it; the post
 * form uses it to start with the minimum and stop adding at the maximum.
 */
export const MIN_POLL_OPTIONS = 2;
export const MAX_POLL_OPTIONS = 10;

/**
 * Roles that post an announcement and archive their own (T-404, D-018): Owner, Managers and Team Leads (the Owner archives any).
 * Kept apart from `SCHEDULING_ROLES`: the set is the same today, but posting and scheduling are different decisions.
 */
export const ANNOUNCING_ROLES = [OWNER_ROLE, "MANAGER", "TL"] as const satisfies readonly Role[];

export function canPostAnnouncements(role: Role): role is (typeof ANNOUNCING_ROLES)[number] {
  return ANNOUNCING_ROLES.some((r) => r === role);
}
