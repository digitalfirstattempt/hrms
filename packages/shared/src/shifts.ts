import type { Role } from "./roles.js";

/**
 * Roles never held to a shift window (T-106, D-024). The Owner sets everyone's shift, so they must
 * always be able to sign in. Their shift may still be stored and shown.
 */
export const SHIFT_EXEMPT_ROLES = ["BOSS"] as const satisfies readonly Role[];

export function isShiftExempt(role: Role): boolean {
  return SHIFT_EXEMPT_ROLES.some((r) => r === role);
}

/**
 * `code` in the API's 403 body when someone signs in, or uses an open session, outside their shift
 * (D-024). The web app shows the body's `message` on a full screen instead of the app.
 */
export const OUTSIDE_SHIFT = "OUTSIDE_SHIFT";
