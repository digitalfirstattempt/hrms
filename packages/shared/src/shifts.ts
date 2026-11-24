import type { Role } from "./roles.js";

/**
 * Roles never held to a shift window (T-106, D-028). The Owner sets everyone's shift, so they must
 * always be able to sign in. Their shift may still be stored and shown.
 */
export const SHIFT_EXEMPT_ROLES = ["BOSS"] as const satisfies readonly Role[];

export function isShiftExempt(role: Role): boolean {
  return SHIFT_EXEMPT_ROLES.some((r) => r === role);
}

/**
 * `code` in the API's 403 body when someone signs in, or uses an open session, outside their shift
 * (D-028). The web app shows the body's `message` on a full screen instead of the app.
 */
export const OUTSIDE_SHIFT = "OUTSIDE_SHIFT";

/**
 * `code` in the API's 403 body when someone signs in, or uses an open session, on a full day of
 * approved leave with no login window covering it (T-2330, D-22330). Shown like `OUTSIDE_SHIFT`.
 */
export const ON_LEAVE = "ON_LEAVE";

/** Who reads, defines and assigns named shifts (T-422, D-082): the Owner only, like every other shift setting (D-028). */
export const SHIFT_TEMPLATE_ROLES = ["BOSS"] as const satisfies readonly Role[];

export function canManageShiftTemplates(role: Role): boolean {
  return SHIFT_TEMPLATE_ROLES.some((r) => r === role);
}

export const SHIFT_NAME_MAX = 60;

/** Most named shifts that may exist at once (archived ones don't count). */
export const SHIFT_TEMPLATES_MAX = 50;

/** Most people one bulk assignment may name; the Owner repeats it for more. */
export const SHIFT_ASSIGN_MAX = 200;

/** What a named-shift change-log row records (T-422, D-082). Mirrors the Prisma enum. */
export const SHIFT_CHANGE_ACTIONS = ["CREATED", "UPDATED", "ARCHIVED", "ASSIGNED"] as const;
export type ShiftChangeAction = (typeof SHIFT_CHANGE_ACTIONS)[number];

/** Who may approve and withdraw a temporary sign-in window outside a shift or on leave (T-1635, D-1642). Which people: `userEditScope`. */
export const LOGIN_WINDOW_ROLES = ["BOSS", "MANAGER"] as const satisfies readonly Role[];

/** The longest a sign-in window may run, in days (both ends included). */
export const LOGIN_WINDOW_MAX_DAYS = 31;

/** The longest reason a window keeps. */
export const LOGIN_WINDOW_REASON_MAX = 200;
