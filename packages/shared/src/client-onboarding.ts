import type { Role } from "./roles.js";

/**
 * Client self-onboarding (T-830, F-097, D-324): a client company opens a staff-issued link and
 * sends company details, contacts and documents. Nothing else: no operational portal. Staff
 * review the submission and approve it into a Client or reject it. The API's Prisma enums
 * `ClientOnboardingStatus`, `ClientOnboardingDocumentKind` and `ClientOnboardingEventKind` use
 * these lists.
 */
export const CLIENT_ONBOARDING_STATUSES = ["PENDING", "APPROVED", "REJECTED"] as const;
export type ClientOnboardingStatus = (typeof CLIENT_ONBOARDING_STATUSES)[number];

export const CLIENT_ONBOARDING_STATUS_LABEL: Record<ClientOnboardingStatus, string> = {
  PENDING: "Waiting for review",
  APPROVED: "Approved",
  REJECTED: "Rejected",
};

/** What a document is. The client picks one per file. */
export const CLIENT_ONBOARDING_DOCUMENT_KINDS = [
  "GST_CERTIFICATE",
  "PAN_CARD",
  "INCORPORATION",
  "ADDRESS_PROOF",
  "AGREEMENT",
  "OTHER",
] as const;
export type ClientOnboardingDocumentKind = (typeof CLIENT_ONBOARDING_DOCUMENT_KINDS)[number];

export const CLIENT_ONBOARDING_DOCUMENT_KIND_LABEL: Record<ClientOnboardingDocumentKind, string> = {
  GST_CERTIFICATE: "GST certificate",
  PAN_CARD: "PAN card",
  INCORPORATION: "Incorporation certificate",
  ADDRESS_PROOF: "Address proof",
  AGREEMENT: "Signed agreement",
  OTHER: "Other",
};

/** What the audit trail records (staff actions only; the public submit is the submission's own created time). */
export const CLIENT_ONBOARDING_EVENT_KINDS = ["INVITED", "REVOKED", "APPROVED", "REJECTED", "EMAILED"] as const;
export type ClientOnboardingEventKind = (typeof CLIENT_ONBOARDING_EVENT_KINDS)[number];

/** Roles that issue links and review submissions: the ones that write clients (Owner, Manager). */
export const CLIENT_ONBOARDING_ROLES = ["BOSS", "MANAGER"] as const satisfies readonly Role[];

export function canManageClientOnboarding(role: Role): boolean {
  return CLIENT_ONBOARDING_ROLES.some((r) => r === role);
}

/** Days a link stays open, and the most a staff member may ask for. */
export const CLIENT_ONBOARDING_INVITE_DAYS = 14;
export const CLIENT_ONBOARDING_INVITE_MAX_DAYS = 60;

/** Most contacts and documents one submission may hold; one document is at most 2 MB (PDF, JPG or PNG). */
export const CLIENT_ONBOARDING_MAX_CONTACTS = 5;
export const CLIENT_ONBOARDING_MAX_DOCUMENTS = 10;

/** The human code of a submission, `ONB-0001`. */
export function clientOnboardingCode(code: number): string {
  return `ONB-${String(code).padStart(4, "0")}`;
}
