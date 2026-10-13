import { CLIENT_STATUSES, CLIENT_STATUS_LABEL } from "./clients.js";
import { REQUIREMENT_STATUSES, REQUIREMENT_STATUS_LABEL } from "./requirements.js";
import type { Role } from "./roles.js";
import { VENDOR_STATUSES, VENDOR_STATUS_LABEL } from "./vendors.js";

/**
 * The standard performance reports (T-602, D-046, tracker F-072): one table per kind over a date range.
 * The API computes every number; the web app only shows and exports what it returns.
 */
export const REPORT_KINDS = ["RECRUITER", "TEAM", "CLIENT", "JOB", "VENDOR"] as const;
export type ReportKind = (typeof REPORT_KINDS)[number];

export const REPORT_LABEL: Record<ReportKind, string> = {
  RECRUITER: "Recruiter performance",
  TEAM: "Team performance",
  CLIENT: "Client performance",
  JOB: "Job performance",
  VENDOR: "Vendor performance",
};

export const REPORT_PURPOSE: Record<ReportKind, string> = {
  RECRUITER: "Submissions, interviews, selections and joinings per recruiter.",
  TEAM: "The same numbers for each team lead's team.",
  CLIENT: "Openings, submissions, joinings and success rate per client.",
  JOB: "Age, submissions and joinings per requirement.",
  VENDOR: "Candidates supplied, joinings and success rate per vendor.",
};

/** Who may open each report. Accounts has none yet: finance reports are a later task (D-046). */
export const REPORT_ROLES: Record<ReportKind, readonly Role[]> = {
  RECRUITER: ["BOSS", "MANAGER", "TL"],
  TEAM: ["BOSS", "MANAGER", "TL"],
  CLIENT: ["BOSS", "MANAGER", "TL"],
  JOB: ["BOSS", "MANAGER", "TL"],
  // A TL has no vendors in their data scope, so the report would always be empty.
  VENDOR: ["BOSS", "MANAGER"],
};

export function reportsForRole(role: Role): ReportKind[] {
  return REPORT_KINDS.filter((kind) => REPORT_ROLES[kind].includes(role));
}

export function canOpenReport(role: Role, kind: ReportKind): boolean {
  return REPORT_ROLES[kind].includes(role);
}

/** The optional `status` filter of a report: the allowed values and their labels. `null` = the report has none. */
export interface ReportStatusFilter {
  values: readonly string[];
  label: Record<string, string>;
}

export const REPORT_STATUS_FILTER: Record<ReportKind, ReportStatusFilter | null> = {
  RECRUITER: null,
  TEAM: null,
  CLIENT: { values: CLIENT_STATUSES, label: CLIENT_STATUS_LABEL },
  JOB: { values: REQUIREMENT_STATUSES, label: REQUIREMENT_STATUS_LABEL },
  VENDOR: { values: VENDOR_STATUSES, label: VENDOR_STATUS_LABEL },
};

/** How a report column's cells are shown. `CODE` is a record code in the mono font, `PERCENT` a number with one decimal. */
export const REPORT_COLUMN_FORMATS = ["TEXT", "CODE", "COUNT", "PERCENT", "DAYS"] as const;
export type ReportColumnFormat = (typeof REPORT_COLUMN_FORMATS)[number];

/** The most rows one CSV export holds. A report with more rows is refused (400) instead of cut short, so the file always matches the screen. */
export const REPORT_EXPORT_MAX_ROWS = 1000;
