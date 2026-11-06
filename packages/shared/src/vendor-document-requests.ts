import type { Role } from "./roles.js";

/**
 * What staff ask a vendor for during onboarding (T-877, F-144, D-333). Mirrors the Prisma enum `VendorDocRequestKind`.
 * `OTHER` takes a free label; the rest have a fixed one and at most one open request each per vendor.
 */
export const VENDOR_DOC_REQUEST_KINDS = [
  "IDENTITY_PROOF",
  "PAN_CARD",
  "BANK_PROOF",
  "GST_CERTIFICATE",
  "COMPANY_REGISTRATION",
  "AGREEMENT",
  "OTHER",
] as const;
export type VendorDocRequestKind = (typeof VENDOR_DOC_REQUEST_KINDS)[number];

export const VENDOR_DOC_REQUEST_KIND_LABEL: Record<VendorDocRequestKind, string> = {
  IDENTITY_PROOF: "Identity proof",
  PAN_CARD: "PAN card",
  BANK_PROOF: "Bank proof (cancelled cheque or statement)",
  GST_CERTIFICATE: "GST certificate",
  COMPANY_REGISTRATION: "Company registration",
  AGREEMENT: "Signed agreement",
  OTHER: "Other document",
};

/**
 * Where one document request stands. `REQUESTED`: staff asked, the vendor has not sent a file. `SUBMITTED`: a file waits
 * for staff. `CORRECTION_NEEDED`: staff left a comment and the vendor must send a corrected file. `ACCEPTED` and
 * `CANCELLED` are final. Mirrors `VendorDocRequestStatus`.
 */
export const VENDOR_DOC_REQUEST_STATUSES = [
  "REQUESTED",
  "SUBMITTED",
  "CORRECTION_NEEDED",
  "ACCEPTED",
  "CANCELLED",
] as const;
export type VendorDocRequestStatus = (typeof VENDOR_DOC_REQUEST_STATUSES)[number];

export const VENDOR_DOC_REQUEST_STATUS_LABEL: Record<VendorDocRequestStatus, string> = {
  REQUESTED: "Requested",
  SUBMITTED: "Submitted",
  CORRECTION_NEEDED: "Correction needed",
  ACCEPTED: "Accepted",
  CANCELLED: "Cancelled",
};

/** Open = not final. An open request blocks approving the vendor (D-334). */
export const VENDOR_DOC_REQUEST_OPEN_STATUSES = ["REQUESTED", "SUBMITTED", "CORRECTION_NEEDED"] as const satisfies readonly VendorDocRequestStatus[];

export function isVendorDocRequestOpen(status: VendorDocRequestStatus): boolean {
  return VENDOR_DOC_REQUEST_OPEN_STATUSES.some((s) => s === status);
}

/** The vendor may send a file only in these two states. */
export const VENDOR_DOC_REQUEST_UPLOAD_STATUSES = ["REQUESTED", "CORRECTION_NEEDED"] as const satisfies readonly VendorDocRequestStatus[];

/** What a history row records. Mirrors `VendorDocRequestEventKind`. */
export const VENDOR_DOC_REQUEST_EVENT_KINDS = [
  "REQUESTED",
  "SUBMITTED",
  "RESUBMITTED",
  "COMMENTED",
  "CORRECTION_REQUESTED",
  "ACCEPTED",
  "CANCELLED",
] as const;
export type VendorDocRequestEventKind = (typeof VENDOR_DOC_REQUEST_EVENT_KINDS)[number];

export const VENDOR_DOC_REQUEST_EVENT_LABEL: Record<VendorDocRequestEventKind, string> = {
  REQUESTED: "Document requested",
  SUBMITTED: "File submitted",
  RESUBMITTED: "Corrected file submitted",
  COMMENTED: "Comment",
  CORRECTION_REQUESTED: "Correction requested",
  ACCEPTED: "Accepted",
  CANCELLED: "Request cancelled",
};

/** Longest comment or request message, in characters. */
export const VENDOR_DOC_REQUEST_COMMENT_MAX = 500;
/** Longest label of an `OTHER` request. */
export const VENDOR_DOC_REQUEST_LABEL_MAX = 80;
/** Files (versions) one request keeps; the vendor cannot resubmit past it. */
export const VENDOR_DOC_REQUEST_MAX_FILES = 10;
/** Staff comments one request keeps (corrections are bounded by the files). */
export const VENDOR_DOC_REQUEST_MAX_COMMENTS = 50;
/** Open requests one vendor may have at once. */
export const VENDOR_DOC_REQUEST_MAX_OPEN = 20;

/** Staff who read a vendor's document requests and history (same as the review). */
export const VENDOR_DOC_REQUEST_READ_ROLES = ["BOSS", "MANAGER", "ACCOUNTS"] as const satisfies readonly Role[];
/** Staff who ask, comment, request a correction, accept and cancel (same as the review's writers). */
export const VENDOR_DOC_REQUEST_WRITE_ROLES = ["BOSS", "MANAGER"] as const satisfies readonly Role[];

export function canWorkVendorDocRequests(role: Role): boolean {
  return VENDOR_DOC_REQUEST_WRITE_ROLES.some((r) => r === role);
}

/** The sentence for an open request where the review is rejected (D-334). */
export const VENDOR_DOC_REQUEST_REJECTED_MESSAGE =
  "This vendor's review is rejected. Reopen it before you ask for or send documents.";
