import type { Role } from "./roles.js";

/** Who opens the Audit Center (T-873, D-189): the Owner only. It reads every area, so the API gives it to nobody else. */
export const AUDIT_ROLES = ["BOSS"] as const satisfies readonly Role[];

export function canViewAudit(role: Role): boolean {
  return AUDIT_ROLES.some((r) => r === role);
}

/** The business areas an audit event belongs to; each is a filter in the Audit Center. */
export const AUDIT_AREAS = [
  "ACCESS", "PEOPLE", "CLIENTS", "REQUIREMENTS", "PIPELINE", "INTERVIEWS", "JOININGS",
  "VENDORS", "FINANCE", "LEAVE", "INCENTIVES", "SETTINGS",
] as const;
export type AuditArea = (typeof AUDIT_AREAS)[number];

export const AUDIT_AREA_LABEL: Record<AuditArea, string> = {
  ACCESS: "Sign-ins and data access",
  PEOPLE: "People and pay",
  CLIENTS: "Clients",
  REQUIREMENTS: "Requirements",
  PIPELINE: "Candidate pipeline",
  INTERVIEWS: "Interviews",
  JOININGS: "Joinings",
  VENDORS: "Vendors",
  FINANCE: "Finance and approvals",
  LEAVE: "Leave",
  INCENTIVES: "Incentives and rewards",
  SETTINGS: "Settings and policies",
};

/** The window the Audit Center reads when no dates are given, and the widest one it accepts, in days (D-190). */
export const AUDIT_DEFAULT_DAYS = 30;
export const AUDIT_MAX_DAYS = 92;

/** The most rows one Audit Center CSV export holds (T-2154, D-22154a); a wider search is refused, never cut short. */
export const AUDIT_EXPORT_MAX_ROWS = 50_000;

/**
 * Prisma enum `SensitiveReadKind` (T-2154, D-22154b): a read of personal or pay data that leaves a `sensitive_reads`
 * row (who, whose, when). An employee's own payslips and documents are not logged; identity numbers keep their own
 * reveal events (`employee_identity_events`, `vendor_identity_events`). File downloads (T-2211f, D-22211f): a vendor's
 * agreement (the signed file and each version's PDF), a client agreement version and an offer letter PDF.
 */
export const SENSITIVE_READ_KINDS = [
  "CANDIDATE_PROFILE",
  "CANDIDATE_RESUME",
  "EMPLOYEE_SALARY",
  "PAYSLIP",
  "EMPLOYEE_DOCUMENT",
  "VENDOR_DOCUMENT",
  "AUDIT_EXPORT",
  "APPLICATION_RESUME",
  "VENDOR_AGREEMENT",
  "CLIENT_AGREEMENT",
  "OFFER_LETTER",
] as const;
export type SensitiveReadKind = (typeof SENSITIVE_READ_KINDS)[number];

export const SENSITIVE_READ_LABEL: Record<SensitiveReadKind, string> = {
  CANDIDATE_PROFILE: "Candidate profile opened",
  CANDIDATE_RESUME: "Candidate resume downloaded",
  EMPLOYEE_SALARY: "Salary viewed",
  PAYSLIP: "Payslip opened",
  EMPLOYEE_DOCUMENT: "Employee document downloaded",
  VENDOR_DOCUMENT: "Vendor KYC document downloaded",
  AUDIT_EXPORT: "Audit log exported",
  APPLICATION_RESUME: "Job applicant resume downloaded",
  VENDOR_AGREEMENT: "Vendor agreement downloaded",
  CLIENT_AGREEMENT: "Client agreement downloaded",
  OFFER_LETTER: "Offer letter downloaded",
};
