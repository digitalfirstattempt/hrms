import type { Role } from "./roles.js";

/**
 * What a staff override does to one published job (T-883, F-150, D-361): `FORCE_VISIBLE` skips the head-start window,
 * `HOLD` hides the job. The API's Prisma enum `VendorVisibilityMode` uses this list.
 */
export const VENDOR_VISIBILITY_MODES = ["FORCE_VISIBLE", "HOLD"] as const;
export type VendorVisibilityMode = (typeof VENDOR_VISIBILITY_MODES)[number];

export const VENDOR_VISIBILITY_MODE_LABEL: Record<VendorVisibilityMode, string> = {
  FORCE_VISIBLE: "Show now",
  HOLD: "Hold back",
};

/** Roles that set and clear overrides: Owner, and Manager inside their own clients' jobs. */
export const VENDOR_VISIBILITY_ROLES = ["BOSS", "MANAGER"] as const satisfies readonly Role[];

export function canOverrideVendorVisibility(role: Role): boolean {
  return VENDOR_VISIBILITY_ROLES.some((r) => r === role);
}

/** The longest reason an override may carry. */
export const MAX_VISIBILITY_REASON = 300;

/** A vendor's tier under the rule (T-883, D-360): priority sees a published job at once, standard after the head start. */
export const VENDOR_VISIBILITY_TIERS = ["PRIORITY", "STANDARD"] as const;
export type VendorVisibilityTier = (typeof VENDOR_VISIBILITY_TIERS)[number];

export const VENDOR_VISIBILITY_TIER_LABEL: Record<VendorVisibilityTier, string> = {
  PRIORITY: "Priority",
  STANDARD: "Standard",
};
