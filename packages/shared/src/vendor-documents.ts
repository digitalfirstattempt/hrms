import type { Role } from "./roles.js";

/**
 * The documents a vendor's standing rests on (T-885, F-152, D-249): bank details, GST, PAN and the signed agreement.
 * The API's Prisma enum `VendorDocumentKind` uses this list. Staff re-verify each on a schedule.
 */
export const VENDOR_DOCUMENT_KINDS = [
  "BANK",
  "GST",
  "PAN",
  "AGREEMENT",
] as const;
export type VendorDocumentKind = (typeof VENDOR_DOCUMENT_KINDS)[number];

export const VENDOR_DOCUMENT_KIND_LABEL: Record<VendorDocumentKind, string> = {
  BANK: "Bank details",
  GST: "GST registration",
  PAN: "PAN",
  AGREEMENT: "Agreement",
};

/** Days between re-verifications until staff set another interval (D-249). */
export const VENDOR_DOCUMENT_DEFAULT_INTERVAL_DAYS: Record<
  VendorDocumentKind,
  number
> = {
  BANK: 180,
  GST: 365,
  PAN: 730,
  AGREEMENT: 365,
};

/** Longest review interval staff may set, in days (three years). */
export const MAX_VENDOR_DOCUMENT_INTERVAL_DAYS = 1095;

/** Longest note kept with a verification or change (D-250). */
export const MAX_VENDOR_DOCUMENT_NOTE = 500;

/**
 * Where a document stands on `today` (a `YYYY-MM-DD` India day): `EXPIRED` once its expiry date has passed,
 * `DUE` once its review day is today or earlier, else `CURRENT`.
 */
export const VENDOR_DOCUMENT_STATES = ["CURRENT", "DUE", "EXPIRED"] as const;
export type VendorDocumentState = (typeof VENDOR_DOCUMENT_STATES)[number];

export const VENDOR_DOCUMENT_STATE_LABEL: Record<VendorDocumentState, string> =
  {
    CURRENT: "Current",
    DUE: "Review due",
    EXPIRED: "Expired",
  };

export function vendorDocumentState(
  dueOn: string,
  expiresOn: string | null,
  today: string,
): VendorDocumentState {
  if (expiresOn !== null && expiresOn < today) return "EXPIRED";
  return dueOn <= today ? "DUE" : "CURRENT";
}

/** What a document's audit row records (D-250): a re-verification, a reported change, or a new schedule. */
export const VENDOR_DOCUMENT_EVENT_KINDS = [
  "VERIFIED",
  "CHANGED",
  "SCHEDULED",
] as const;
export type VendorDocumentEventKind =
  (typeof VENDOR_DOCUMENT_EVENT_KINDS)[number];

export const VENDOR_DOCUMENT_EVENT_LABEL: Record<
  VendorDocumentEventKind,
  string
> = {
  VERIFIED: "Re-verified",
  CHANGED: "Change reported",
  SCHEDULED: "Schedule changed",
};

/** Who may mark a vendor's document re-verified or change its schedule: the roles that write vendors. */
export const VENDOR_DOCUMENT_WRITE_ROLES = [
  "BOSS",
  "MANAGER",
] as const satisfies readonly Role[];

export function canWriteVendorDocuments(role: Role): boolean {
  return VENDOR_DOCUMENT_WRITE_ROLES.some((r) => r === role);
}
