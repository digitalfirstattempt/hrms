/**
 * Files kept on a vendor (T-2461, D-22461): uploaded by staff or by the vendor in the portal, unasked. The kinds, read and
 * write roles are the document requests' (`VENDOR_DOC_REQUEST_KINDS`, `VENDOR_DOC_REQUEST_READ_ROLES`,
 * `VENDOR_DOC_REQUEST_WRITE_ROLES` in `vendor-document-requests.ts`); this file holds only what is new.
 */

/** Longest title of a vendor file, in characters. */
export const VENDOR_FILE_TITLE_MAX = 120;
/** Longest note on a vendor file, in characters. */
export const VENDOR_FILE_NOTE_MAX = 500;
/** A file whose expiry day is this many days away or fewer (and not past) shows as expiring. */
export const VENDOR_FILE_EXPIRING_DAYS = 30;

export const VENDOR_FILE_EXPIRY_STATES = ["EXPIRED", "EXPIRING"] as const;
export type VendorFileExpiryState = (typeof VENDOR_FILE_EXPIRY_STATES)[number];

export const VENDOR_FILE_EXPIRY_LABEL: Record<VendorFileExpiryState, string> = {
  EXPIRED: "Expired",
  EXPIRING: "Expiring soon",
};

const DAY_MS = 24 * 60 * 60 * 1000;

function dayNumber(day: string): number | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
  if (!match) return null;
  return Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])) / DAY_MS;
}

/**
 * Where a file's expiry stands on `today` (both `YYYY-MM-DD`, India business days): `EXPIRED` once the expiry day is
 * past (the expiry day itself is the last valid day), `EXPIRING` from `VENDOR_FILE_EXPIRING_DAYS` days before it, else
 * `null` (also for no expiry or a day that does not parse).
 */
export function vendorFileExpiry(expiresOn: string | null | undefined, today: string): VendorFileExpiryState | null {
  if (!expiresOn) return null;
  const end = dayNumber(expiresOn);
  const now = dayNumber(today);
  if (end === null || now === null) return null;
  if (end < now) return "EXPIRED";
  if (end - now <= VENDOR_FILE_EXPIRING_DAYS) return "EXPIRING";
  return null;
}

/**
 * Where a row of a vendor's "All documents" list comes from (D-22461). `FILE`: a `vendor_files` row (paged on the
 * server). `REQUEST`: the latest file sent for a document request, registration KYC included. `AGREEMENT`: the signed
 * agreement or a commercial agreement version's PDF.
 */
export const VENDOR_DOCUMENT_SOURCES = ["FILE", "REQUEST", "AGREEMENT"] as const;
export type VendorDocumentSource = (typeof VENDOR_DOCUMENT_SOURCES)[number];

export const VENDOR_DOCUMENT_SOURCE_LABEL: Record<VendorDocumentSource, string> = {
  FILE: "Uploaded file",
  REQUEST: "Document request",
  AGREEMENT: "Agreement",
};

/** Most rows of each other source (requests, agreement versions) the "All documents" list carries beside the page. */
export const VENDOR_DOCUMENT_OTHERS_MAX = 50;
