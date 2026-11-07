import type { Role } from "./roles.js";

/**
 * Agency usage analytics (T-829, F-096, D-760 to D-764). Seats, storage, AI and API calls come from the T-824 counters;
 * feature adoption is derived from rows the modules already write, so nothing tracks page views.
 */

/** Who reads their own agency's analytics. The platform operator reads every agency's (`isPlatformOperator`). */
export const USAGE_ANALYTICS_ROLES = ["BOSS"] as const satisfies readonly Role[];

/** A module counts as in use when it wrote a record in this many days. */
export const USAGE_ADOPTION_DAYS = 30;

/** Months of AI and API calls shown, this month included. */
export const USAGE_HISTORY_MONTHS = 6;

/** Months of seats and per-module adoption shown, this month included (T-1600, D-847). */
export const USAGE_TREND_MONTHS = 12;

/** The modules whose use is counted (each by the records it created in the window), in display order. */
export const ADOPTION_MODULES = [
  "CLIENTS",
  "REQUIREMENTS",
  "CANDIDATES",
  "SUBMISSIONS",
  "INTERVIEWS",
  "JOININGS",
  "INVOICES",
  "ATTENDANCE",
  "PAYROLL",
  "TASKS",
  "LEADS",
  "EXPENSES",
  "VENDORS",
  "SUPPORT",
] as const;
export type AdoptionModule = (typeof ADOPTION_MODULES)[number];

export const ADOPTION_MODULE_LABEL: Record<AdoptionModule, string> = {
  CLIENTS: "Clients added",
  REQUIREMENTS: "Requirements opened",
  CANDIDATES: "Candidates added",
  SUBMISSIONS: "Candidates submitted",
  INTERVIEWS: "Interviews scheduled",
  JOININGS: "Joinings scheduled",
  INVOICES: "Invoices raised",
  ATTENDANCE: "Attendance check-ins",
  PAYROLL: "Payslips generated",
  TASKS: "Tasks created",
  LEADS: "Leads captured",
  EXPENSES: "Expenses logged",
  VENDORS: "Vendors added",
  SUPPORT: "Support requests",
};
