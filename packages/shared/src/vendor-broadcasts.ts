import type { Role } from "./roles.js";

/**
 * Why staff told vendors about a job (T-890, F-157, D-300): a new job, a change to one, or its closure.
 * The API's Prisma enum `VendorBroadcastKind` uses this list.
 */
export const VENDOR_BROADCAST_KINDS = ["NEW_JOB", "JOB_UPDATED", "JOB_CLOSED"] as const;
export type VendorBroadcastKind = (typeof VENDOR_BROADCAST_KINDS)[number];

export const VENDOR_BROADCAST_KIND_LABEL: Record<VendorBroadcastKind, string> = {
  NEW_JOB: "New job",
  JOB_UPDATED: "Job updated",
  JOB_CLOSED: "Job closed",
};

/** Where one vendor's copy stands: `SENT` when the broadcast is made, `SEEN` once the vendor opened it in the portal. */
export const VENDOR_BROADCAST_DELIVERIES = ["SENT", "SEEN"] as const;
export type VendorBroadcastDelivery = (typeof VENDOR_BROADCAST_DELIVERIES)[number];

export const VENDOR_BROADCAST_DELIVERY_LABEL: Record<VendorBroadcastDelivery, string> = {
  SENT: "Sent",
  SEEN: "Seen",
};

/** Most vendors one broadcast may reach, and the longest message it may carry. */
export const MAX_BROADCAST_VENDORS = 100;
export const MAX_BROADCAST_MESSAGE = 1000;

/** Roles that may send and read broadcasts: the ones that manage vendors (Owner, Manager). */
export const VENDOR_BROADCAST_ROLES = ["BOSS", "MANAGER"] as const satisfies readonly Role[];

export function canBroadcastToVendors(role: Role): boolean {
  return VENDOR_BROADCAST_ROLES.some((r) => r === role);
}
