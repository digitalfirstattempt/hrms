import type { Role } from "./roles.js";

/**
 * Whether a partner agency (vendor, T-307, D-040) is working with us. The API's Prisma enum
 * `VendorStatus` uses this list. Only an `ACTIVE` vendor can sign in to the vendor portal (T-701).
 */
export const VENDOR_STATUSES = ["ACTIVE", "ON_HOLD", "INACTIVE"] as const;
export type VendorStatus = (typeof VENDOR_STATUSES)[number];

export const VENDOR_STATUS_LABEL: Record<VendorStatus, string> = {
  ACTIVE: "Active",
  ON_HOLD: "On hold",
  INACTIVE: "Inactive",
};

/** Roles that may add, edit and archive vendors, and give them a portal login (T-307, T-701). */
export const VENDOR_WRITE_ROLES = ["BOSS", "MANAGER"] as const satisfies readonly Role[];

export function canWriteVendors(role: Role): boolean {
  return VENDOR_WRITE_ROLES.some((r) => r === role);
}
