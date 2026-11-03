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
