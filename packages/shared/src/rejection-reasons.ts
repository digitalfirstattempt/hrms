import type { Role } from "./roles.js";

/** Who adds, changes and archives the rejection reasons (T-882, F-149): the Owner only, they are the agency's rules. */
export const REJECTION_REASON_ROLES = ["BOSS"] as const satisfies readonly Role[];

export function canManageRejectionReasons(role: Role): boolean {
  return REJECTION_REASON_ROLES.some((r) => r === role);
}

/** The most reasons the catalog holds; a drop-down of dozens is not a catalog anyone keeps clean. */
export const REJECTION_REASONS_MAX = 50;
export const REJECTION_REASON_LABEL_MAX = 80;
/** The longest sentence a vendor is told about a dropped candidate. */
export const REJECTION_REASON_FEEDBACK_MAX = 300;
