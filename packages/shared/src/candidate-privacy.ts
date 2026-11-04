import { RECRUITING_ROLES, type Role } from "./roles.js";

/**
 * Candidate consent and privacy (T-839, F-106, D-261..D-263). Consent is an append-only log per candidate and purpose;
 * a data subject request (the candidate asks to see or erase their data) is a row with a due day; the Owner resolves it.
 */

/** What a candidate agrees to. Prisma enum `ConsentPurpose`. */
export const CONSENT_PURPOSES = ["PROCESSING", "CLIENT_SHARING"] as const;
export type ConsentPurpose = (typeof CONSENT_PURPOSES)[number];

export const CONSENT_PURPOSE_LABEL: Record<ConsentPurpose, string> = {
  PROCESSING: "Keep and process my data",
  CLIENT_SHARING: "Share my profile with clients",
};

/** Prisma enum `ConsentStatus`. */
export const CONSENT_STATUSES = ["GRANTED", "WITHDRAWN"] as const;
export type ConsentStatus = (typeof CONSENT_STATUSES)[number];

export const CONSENT_STATUS_LABEL: Record<ConsentStatus, string> = {
  GRANTED: "Agreed",
  WITHDRAWN: "Withdrawn",
};

/** How the consent reached us. `VENDOR` is never written: it labels `candidates.vendorConsentAt` in the summary. Prisma enum `ConsentSource`. */
export const CONSENT_SOURCES = ["VERBAL", "WRITTEN", "EMAIL", "WHATSAPP"] as const;
export type ConsentSource = (typeof CONSENT_SOURCES)[number];
export type ConsentSourceShown = ConsentSource | "VENDOR";

export const CONSENT_SOURCE_LABEL: Record<ConsentSourceShown, string> = {
  VERBAL: "On a call",
  WRITTEN: "In writing",
  EMAIL: "By email",
  WHATSAPP: "On WhatsApp",
  VENDOR: "Confirmed by the vendor",
};

export const CONSENT_NOTE_MAX = 500;

/** What a candidate asks for. Prisma enum `PrivacyRequestKind`. */
export const PRIVACY_REQUEST_KINDS = ["ACCESS", "ERASURE"] as const;
export type PrivacyRequestKind = (typeof PRIVACY_REQUEST_KINDS)[number];

export const PRIVACY_REQUEST_KIND_LABEL: Record<PrivacyRequestKind, string> = {
  ACCESS: "Copy of my data",
  ERASURE: "Erase my data",
};

/** Prisma enum `PrivacyRequestStatus`. */
export const PRIVACY_REQUEST_STATUSES = ["OPEN", "COMPLETED", "REJECTED"] as const;
export type PrivacyRequestStatus = (typeof PRIVACY_REQUEST_STATUSES)[number];

export const PRIVACY_REQUEST_STATUS_LABEL: Record<PrivacyRequestStatus, string> = {
  OPEN: "Open",
  COMPLETED: "Done",
  REJECTED: "Declined",
};

/** Days from the request to the day it must be answered. */
export const PRIVACY_REQUEST_DUE_DAYS = 30;
export const PRIVACY_NOTE_MAX = 1000;

/** Who records consent and logs a request: everyone who can see the candidate, in their data scope. */
export const CANDIDATE_PRIVACY_LOG_ROLES = RECRUITING_ROLES;

/** Who sees the request queue, exports a candidate's data, resolves a request and reads the review list: the Owner only. */
export const CANDIDATE_PRIVACY_ADMIN_ROLES = ["BOSS"] as const satisfies readonly Role[];

export function canLogCandidatePrivacy(role: Role): boolean {
  return CANDIDATE_PRIVACY_LOG_ROLES.some((r) => r === role);
}

export function canAdminCandidatePrivacy(role: Role): boolean {
  return CANDIDATE_PRIVACY_ADMIN_ROLES.some((r) => r === role);
}

/** The name an erased candidate keeps, so lists and submissions still read. */
export const ERASED_CANDIDATE_NAME = "Erased candidate";
