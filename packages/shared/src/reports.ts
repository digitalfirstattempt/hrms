import { CLIENT_STATUSES, CLIENT_STATUS_LABEL } from "./clients.js";
import { EXPENSE_CATEGORIES, EXPENSE_CATEGORY_LABEL } from "./expenses.js";
import { REQUIREMENT_STATUSES, REQUIREMENT_STATUS_LABEL } from "./requirements.js";
import type { Role } from "./roles.js";
import { VENDOR_STATUSES, VENDOR_STATUS_LABEL } from "./vendors.js";

/**
 * The standard reports (T-602, D-046, tracker F-072): one table per kind over a date range. Five are
 * recruitment performance, three are finance (T-604, D-063, T-835, D-231). The API computes every number; the web app
 * only shows and exports what it returns.
 */
export const REPORT_KINDS = ["RECRUITER", "TEAM", "CLIENT", "JOB", "VENDOR", "CLIENT_BILLING", "EXPENSES", "CLIENT_PROFITABILITY", "PLACEMENT_PROFITABILITY", "BILLING_DISPUTES"] as const;
export type ReportKind = (typeof REPORT_KINDS)[number];

export const REPORT_LABEL: Record<ReportKind, string> = {
  RECRUITER: "Recruiter performance",
  TEAM: "Team performance",
  CLIENT: "Client performance",
  JOB: "Job performance",
  VENDOR: "Vendor performance",
  CLIENT_BILLING: "Client billing",
  EXPENSES: "Expenses",
  CLIENT_PROFITABILITY: "Client profitability",
  PLACEMENT_PROFITABILITY: "Placement profitability",
  BILLING_DISPUTES: "Billing disputes",
};

export const REPORT_PURPOSE: Record<ReportKind, string> = {
  RECRUITER: "Submissions, interviews, selections and joinings per recruiter.",
  TEAM: "The same numbers for each team lead's team.",
  CLIENT: "Openings, submissions, joinings and success rate per client.",
  JOB: "Age, submissions and joinings per requirement.",
  VENDOR: "Candidates supplied, joinings and success rate per vendor.",
  CLIENT_BILLING: "Invoiced, collected and outstanding per client.",
  EXPENSES: "Expenses by month and category.",
  CLIENT_PROFITABILITY: "Revenue less vendor payouts, and the margin, per client.",
  PLACEMENT_PROFITABILITY: "Revenue less the vendor payout, and the margin, per placement.",
  BILLING_DISPUTES: "Contested, credited, debited and upheld per client and month, with the notes raised.",
};

/** The hint inside a report's search box: what the search matches. */
export const REPORT_SEARCH_HINT: Record<ReportKind, string> = {
  RECRUITER: "Search by name",
  TEAM: "Search by name",
  CLIENT: "Search by name",
  JOB: "Search job or client",
  VENDOR: "Search by name",
  CLIENT_BILLING: "Search by client",
  EXPENSES: "Search expense title",
  CLIENT_PROFITABILITY: "Search by client",
  PLACEMENT_PROFITABILITY: "Search candidate, client or job",
  BILLING_DISPUTES: "Search client, invoice number or description",
};

const PIPELINE_NOTE =
  "Submissions, interviews, selections and joinings are counted in the dates above (India time). A joining counts on its joining date while the candidate is at Joined. Interviews leave out cancelled rounds. Success % is joinings divided by submissions. The total row covers every row that matches, not only this page.";

/** How a report's numbers are counted, shown under its table. */
export const REPORT_NOTE: Record<ReportKind, string> = {
  RECRUITER: PIPELINE_NOTE,
  TEAM: PIPELINE_NOTE,
  CLIENT: PIPELINE_NOTE,
  JOB: PIPELINE_NOTE,
  VENDOR: PIPELINE_NOTE,
  CLIENT_BILLING:
    "Counts the issued invoices dated in the dates above (void invoices left out). Collected is the cash received on them, TDS is what the client withheld, and Outstanding is what they still owe today: invoiced less collected and TDS. The total row covers every client that matches, not only this page.",
  EXPENSES:
    "Counts expenses spent in the dates above, by month. Approved and pending expenses are counted; rejected ones are left out. The total row covers every row that matches, not only this page.",
  CLIENT_PROFITABILITY:
    "Revenue is the issued invoices dated in the dates above, before GST, less the approved write-offs on them (void invoices left out). Vendor payouts are the payouts due in the dates above on the client's placements (cancelled ones left out). Profit is revenue less vendor payouts, and Margin is profit divided by revenue. Other direct costs are not counted: expenses are not linked to a client. The total row covers every client that matches, not only this page.",
  PLACEMENT_PROFITABILITY:
    "One row per placement (a candidate placed at a client's job). Revenue is the placement's invoice lines on issued invoices dated in the dates above, before GST, less its share of the approved write-offs on those invoices (void invoices left out). Vendor payout is the placement's payout due in the dates above (cancelled ones left out). Profit is revenue less vendor payout, and Margin is profit divided by revenue. A placement with a payout and no invoice yet shows a loss. Search a client's name to list its placements: they add up to that client's row in Client profitability. The total row covers every placement that matches, not only this page.",
  BILLING_DISPUTES:
    "Counts the billing disputes and client deductions recorded in the dates above (withdrawn ones left out), in the month they were recorded, with their outcome. Contested is the taxable amount the client disputed. Credited and Debited (month recorded) are the taxable value of the credit and debit notes those disputes raised, filed under the month the dispute was recorded in (listed under Notes raised). Credited and Debited (note month) are the same notes filed under the month of the note's own date, so a month shows exactly the notes dated in it, even when its dispute was recorded in another month. Upheld is the contested amount of disputes that ended with no change to the invoice. The total row uses the same sums as the Disputes tab of Invoices and covers every row that matches, not only this page.",
};

/** Who may open each report. Finance reports are for the Owner, Managers (their own clients and team) and Accounts (T-604, D-063). */
export const REPORT_ROLES: Record<ReportKind, readonly Role[]> = {
  RECRUITER: ["BOSS", "MANAGER", "TL"],
  TEAM: ["BOSS", "MANAGER", "TL"],
  CLIENT: ["BOSS", "MANAGER", "TL"],
  JOB: ["BOSS", "MANAGER", "TL"],
  // A TL has no vendors in their data scope, so the report would always be empty.
  VENDOR: ["BOSS", "MANAGER"],
  // A TL has no invoices or expenses in their data scope either.
  CLIENT_BILLING: ["BOSS", "MANAGER", "ACCOUNTS"],
  EXPENSES: ["BOSS", "MANAGER", "ACCOUNTS"],
  // A TL and a Recruiter have no invoices in their data scope (T-835, D-231).
  CLIENT_PROFITABILITY: ["BOSS", "MANAGER", "ACCOUNTS"],
  PLACEMENT_PROFITABILITY: ["BOSS", "MANAGER", "ACCOUNTS"],
  // The dispute roles (T-1170, D-380): the Owner, a Manager on their own clients, Accounts.
  BILLING_DISPUTES: ["BOSS", "MANAGER", "ACCOUNTS"],
};

export function reportsForRole(role: Role): ReportKind[] {
  return REPORT_KINDS.filter((kind) => REPORT_ROLES[kind].includes(role));
}

export function canOpenReport(role: Role, kind: ReportKind): boolean {
  return REPORT_ROLES[kind].includes(role);
}

/**
 * The optional `status` filter of a report: the allowed values and their labels. `null` = the report has none.
 * `noun` is what the filter is called on screen and in errors: "status", or "category" for expenses (the query key stays `status`).
 */
export interface ReportStatusFilter {
  noun: "status" | "category";
  values: readonly string[];
  label: Record<string, string>;
}

export const REPORT_STATUS_FILTER: Record<ReportKind, ReportStatusFilter | null> = {
  RECRUITER: null,
  TEAM: null,
  CLIENT: { noun: "status", values: CLIENT_STATUSES, label: CLIENT_STATUS_LABEL },
  JOB: { noun: "status", values: REQUIREMENT_STATUSES, label: REQUIREMENT_STATUS_LABEL },
  VENDOR: { noun: "status", values: VENDOR_STATUSES, label: VENDOR_STATUS_LABEL },
  CLIENT_BILLING: null,
  EXPENSES: { noun: "category", values: EXPENSE_CATEGORIES, label: EXPENSE_CATEGORY_LABEL },
  CLIENT_PROFITABILITY: null,
  PLACEMENT_PROFITABILITY: null,
  BILLING_DISPUTES: null,
};

/** The reports that can be narrowed to one invoice cost centre (T-1486). */
export const REPORT_COST_CENTRE_FILTER: readonly ReportKind[] = ["CLIENT_BILLING"];

/**
 * How a report column's cells are shown. `CODE` is a record code in the mono font, `PERCENT` a number with one decimal,
 * `MONEY` integer paise (the screen shows rupees, the CSV writes rupees with two decimals), `BASIS_POINTS` an integer in
 * hundredths of a percent (`1250` is 12.50%; T-835, D-232).
 */
export const REPORT_COLUMN_FORMATS = ["TEXT", "CODE", "COUNT", "PERCENT", "DAYS", "MONEY", "BASIS_POINTS"] as const;
export type ReportColumnFormat = (typeof REPORT_COLUMN_FORMATS)[number];

/** The most rows one CSV export holds. A report with more rows is refused (400) instead of cut short, so the file always matches the screen. */
export const REPORT_EXPORT_MAX_ROWS = 1000;

/** The fewest and the most recruiters one comparison holds (T-772, D-046): side by side needs two, and five columns still fit a screen. */
export const RECRUITER_COMPARE_MIN = 2;
export const RECRUITER_COMPARE_MAX = 5;

/** The name of the Compare tab on the Reports page, which sits after the report tabs for roles that open the Recruiter report. */
export const RECRUITER_COMPARE_LABEL = "Compare recruiters";

/**
 * Recruiter workload (T-844, F-111, D-157): the most open jobs one recruiter is meant to work at once. A fixed
 * number, not a per-person setting: a recruiter with fewer jobs has room, with more is over capacity.
 */
export const RECRUITER_JOB_CAPACITY = 5;

export const WORKLOAD_LEVELS = ["AVAILABLE", "FULL", "OVER"] as const;
export type WorkloadLevel = (typeof WORKLOAD_LEVELS)[number];

export const WORKLOAD_LEVEL_LABEL: Record<WorkloadLevel, string> = {
  AVAILABLE: "Has room",
  FULL: "At capacity",
  OVER: "Over capacity",
};

/** How loaded a recruiter is, from the number of open jobs they are assigned to. */
export function workloadLevel(openJobs: number): WorkloadLevel {
  if (openJobs > RECRUITER_JOB_CAPACITY) return "OVER";
  return openJobs === RECRUITER_JOB_CAPACITY ? "FULL" : "AVAILABLE";
}

/** The name of the Workload tab on the Reports page, next to Compare recruiters, for the roles that open the Recruiter report. */
export const WORKLOAD_TAB_LABEL = "Workload";

/** The name of the Dropouts tab on the Reports page, for the roles that open the Recruiter report (T-842, F-109, D-171). */
export const DROPOUTS_TAB_LABEL = "No-shows & dropouts";

/** The longest window the dropout analytics reads, in days: it reads the window's rows once, so a window is bounded (D-172). */
export const DROPOUT_MAX_DAYS = 366;

/** What the dropout reasons list calls a drop with no catalog reason: the reason is never required (T-882). */
export const DROPOUT_NO_REASON_LABEL = "No reason given";

/**
 * Saved report filters (T-1909, D-1909): a person names the search, status and cost centre they set on one standard report and
 * opens them again later. They are private to the person who saved them; the dates are never saved.
 */
export const SAVED_FILTER_NAME_MAX = 60;

/** Most saved filter sets one person keeps for one report. */
export const SAVED_FILTERS_PER_REPORT_MAX = 20;
