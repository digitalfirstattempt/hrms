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
export const REPORT_KINDS = ["RECRUITER", "TEAM", "CLIENT", "JOB", "VENDOR", "CLIENT_BILLING", "EXPENSES", "CLIENT_PROFITABILITY", "PLACEMENT_PROFITABILITY", "BILLING_DISPUTES", "APPLICATION_SOURCES"] as const;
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
  APPLICATION_SOURCES: "Applications by source",
};

export const REPORT_PURPOSE: Record<ReportKind, string> = {
  RECRUITER: "Submissions, interviews, selections and joinings per recruiter.",
  TEAM: "The same numbers for each team lead's team.",
  CLIENT: "Openings, submissions, joinings and success rate per client.",
  JOB: "Age, submissions and joinings per requirement.",
  VENDOR: "Candidates supplied, how many were selected and placed, and the success rate per vendor.",
  CLIENT_BILLING: "Invoiced, collected and outstanding per client.",
  EXPENSES: "Expenses by month and category.",
  CLIENT_PROFITABILITY: "Revenue less vendor payouts, and the margin, per client.",
  PLACEMENT_PROFITABILITY: "Revenue less the vendor payout, and the margin, per placement.",
  BILLING_DISPUTES: "Contested, credited, debited and upheld per client and month, with the notes raised.",
  APPLICATION_SOURCES: "Public job applications per month, source and job, and how many became candidates.",
};

/** The hint inside a report's search box: what the search matches. */
export const REPORT_SEARCH_HINT: Record<ReportKind, string> = {
  RECRUITER: "Search by name",
  TEAM: "Search by name",
  CLIENT: "Search by name",
  JOB: "Search job or client",
  VENDOR: "Search by name",
  CLIENT_BILLING: "Search by client",
  EXPENSES: "Search title or notes",
  CLIENT_PROFITABILITY: "Search by client",
  PLACEMENT_PROFITABILITY: "Search candidate, client or job",
  BILLING_DISPUTES: "Search client, invoice number or description",
  APPLICATION_SOURCES: "Search source or job",
};

const WINDOW_NOTE =
  "The dates start as the whole of this month (India time), so interviews still to come this month are counted, as on the dashboard and Performance.";

const PIPELINE_NOTE = `Submissions, interviews, selections and joinings are counted in the dates above. ${WINDOW_NOTE} A joining counts on its joining date while the candidate is at Joined. Interviews leave out cancelled rounds. Success % is joinings divided by submissions. The total row covers every row that matches, not only this page.`;

/**
 * The id of the one extra row a report adds after its last named row, for work in the caller's data that no named row holds
 * (T-2508, D-22508e). It has no record behind it, and a card that lists people or clients leaves it out.
 */
export const REPORT_OTHERS_ID = "others";

/** How a report's numbers are counted, shown under its table. */
export const REPORT_NOTE: Record<ReportKind, string> = {
  RECRUITER: `${PIPELINE_NOTE} Others is the work you can see that belongs to nobody listed here: the Owner, Managers, Team Leads and people who have left. With it, the total equals the Team, Client and Job reports. It is left out while you search. The Performance page ranks a recruiter on all their work; a Manager sees only the work on their own clients here.`,
  TEAM: `${PIPELINE_NOTE} A team is the Team Lead and the people who report to them. Others is the work you can see that belongs to no team listed here: the Owner, Managers and people without a Team Lead. With it, the total equals the Recruiter, Client and Job reports. It is left out while you search.`,
  CLIENT: `${PIPELINE_NOTE} Other clients is the work you can see on clients not listed here, such as archived ones. With it, the total equals the Recruiter, Team and Job reports. It is left out while you search or pick a status.`,
  JOB: `${PIPELINE_NOTE} Other jobs is the work you can see on jobs not listed here: a Team Lead's list holds only the jobs assigned to their team. With it, the total equals the Recruiter, Team and Client reports. It is left out while you search or pick a status.`,
  VENDOR: `Candidates supplied, Ever selected, Placed and Success % follow the candidates each vendor supplied in the dates above, with the same rule as Vendors > Performance: Ever selected keeps a candidate who dropped out later, Placed is at Joined now, and Success % is placed divided by supplied. Submissions, interviews and joinings are counted on their own date, for candidates supplied at any time. ${WINDOW_NOTE} The total row covers every row that matches, not only this page.`,
  CLIENT_BILLING:
    "Counts the issued invoices dated in the dates above (void invoices left out), with GST. Collected on these is the cash received on them to date, whenever it came in, so it is not what you collected in the dates above. TDS is what the client withheld. Write-offs and credits is what credit notes and approved write-offs settled. Outstanding today is invoiced less these three. Debit notes are not in Invoiced or Outstanding. The total row covers every client that matches, not only this page.",
  EXPENSES:
    "Counts expenses spent in the dates above, by month. Approved and pending expenses are counted; rejected ones are left out. Search looks in the title and the notes, as the Expenses page does. The total row covers every row that matches, not only this page.",
  CLIENT_PROFITABILITY:
    "Revenue is the issued invoices dated in the dates above, before GST, less the approved write-offs and credit notes on them (void invoices left out). Vendor payouts are the payouts due in the dates above on the client's placements (cancelled ones left out). Profit is revenue less vendor payouts, and Margin is profit divided by revenue. Other direct costs are not counted: expenses are not linked to a client. The total row covers every client that matches, not only this page.",
  PLACEMENT_PROFITABILITY:
    "One row per placement (a candidate placed at a client's job). Revenue is the placement's invoice lines on issued invoices dated in the dates above, before GST, less its share of the approved write-offs and credit notes on those invoices (void invoices left out). Vendor payout is the placement's payout due in the dates above (cancelled ones left out). Profit is revenue less vendor payout, and Margin is profit divided by revenue. A placement with a payout and no invoice yet shows a loss. Search a client's name to list its placements. Client profitability can show more revenue for that client: it also counts invoice lines with no placement, such as monthly staff billing. The total row covers every placement that matches, not only this page.",
  BILLING_DISPUTES:
    "Counts the billing disputes and client deductions recorded in the dates above (withdrawn ones left out), in the month they were recorded, with their outcome. Contested is the taxable amount the client disputed. Credited and Debited (month recorded) are the taxable value of the credit and debit notes those disputes raised, filed under the month the dispute was recorded in (listed under Notes raised). Credited and Debited (note month) are the same notes filed under the month of the note's own date, so a month shows exactly the notes dated in it, even when its dispute was recorded in another month. Upheld is the contested amount of disputes that ended with no change to the invoice. The total row uses the same sums as the Disputes tab of Invoices and covers every row that matches, not only this page.",
  APPLICATION_SOURCES:
    "Counts the forms sent through public job links in the dates above (India time), by the month they were sent, the source of the link and the job. Made candidates is how many of those forms staff have turned into candidates so far. The same rows as the Applications tab: your jobs only. The total row covers every row that matches, not only this page.",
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
  // The roles that read applications and open Reports (T-1801); a Recruiter has no Reports page.
  APPLICATION_SOURCES: ["BOSS", "MANAGER", "TL"],
};

/**
 * Reports that hold client revenue (T-1767, D-2172, Excel FLOW-016 "no client rate leakage"). A schedule mails them only
 * to people whose own role opens them, so a Manager cannot send one to a TL or a Recruiter.
 */
export const CLIENT_REVENUE_REPORTS = [
  "CLIENT_BILLING",
  "CLIENT_PROFITABILITY",
  "PLACEMENT_PROFITABILITY",
  "BILLING_DISPUTES",
] as const satisfies readonly ReportKind[];

/**
 * The roles a scheduled report of `kind` may be mailed to, or `null` for any role (T-1767, D-2172). The API checks
 * recipients and filters the recipient picker with it (T-2100), and the web picker drops people it rules out.
 */
export function reportRecipientRoles(kind: ReportKind): readonly Role[] | null {
  return (CLIENT_REVENUE_REPORTS as readonly ReportKind[]).includes(kind) ? REPORT_ROLES[kind] : null;
}

/** Whether a scheduled report of `kind` may be mailed to a person with `role`. */
export function canReceiveReport(role: Role, kind: ReportKind): boolean {
  return reportRecipientRoles(kind)?.includes(role) ?? true;
}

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
  APPLICATION_SOURCES: null,
};

/** The reports that can be listed with the most joinings first (`sort=joinings`, T-2508), for the dashboard cards. */
export const REPORT_JOININGS_SORT: readonly ReportKind[] = ["RECRUITER", "CLIENT", "VENDOR"];

/** The reports that can be narrowed to one invoice cost centre (T-1486). */
export const REPORT_COST_CENTRE_FILTER: readonly ReportKind[] = ["CLIENT_BILLING"];

/**
 * How a report column's cells are shown. `CODE` is a record code in the mono font, `PERCENT` a number with one decimal,
 * `MONEY` integer paise (the screen shows rupees, the CSV writes rupees with two decimals), `BASIS_POINTS` an integer in
 * hundredths of a percent (`1250` is 12.50%; T-835, D-232), `DATE` a business day `YYYY-MM-DD` (the screen and the PDF show "9 Oct 2026", Excel holds a real date, the CSV keeps `YYYY-MM-DD`; T-2508).
 */
export const REPORT_COLUMN_FORMATS = ["TEXT", "CODE", "COUNT", "PERCENT", "DAYS", "MONEY", "BASIS_POINTS", "DATE"] as const;
export type ReportColumnFormat = (typeof REPORT_COLUMN_FORMATS)[number];

/** The most rows one CSV export holds. A report with more rows is refused (400) instead of cut short, so the file always matches the screen. */
export const REPORT_EXPORT_MAX_ROWS = 1000;

/** The fewest and the most recruiters one comparison holds (T-772, D-046): side by side needs two, and five columns still fit a screen. */
export const RECRUITER_COMPARE_MIN = 2;
export const RECRUITER_COMPARE_MAX = 5;

/** The name of the Compare tab on the Reports page, which sits after the report tabs for roles that open the Recruiter report. */
export const RECRUITER_COMPARE_LABEL = "Compare recruiters";

/**
 * Recruiter workload (T-844, F-111, D-157, T-2070, D-2300): the most open jobs one recruiter is meant to work at once.
 * Each person may have their own capacity (`users.jobCapacity`); a person without one uses the agency's
 * `reports.recruiterJobCapacity` setting, whose default is this number.
 */
export const DEFAULT_RECRUITER_JOB_CAPACITY = 5;
/** The smallest and largest capacity the Owner or a Manager may set, for the agency or one person. */
export const JOB_CAPACITY_MIN = 1;
export const JOB_CAPACITY_MAX = 50;

export const WORKLOAD_LEVELS = ["AVAILABLE", "FULL", "OVER"] as const;
export type WorkloadLevel = (typeof WORKLOAD_LEVELS)[number];

export const WORKLOAD_LEVEL_LABEL: Record<WorkloadLevel, string> = {
  AVAILABLE: "Has room",
  FULL: "At capacity",
  OVER: "Over capacity",
};

/** A person's capacity: their own when set, else the agency's. */
export function jobCapacityOf(own: number | null, agencyDefault: number): number {
  return own ?? agencyDefault;
}

/** How loaded a recruiter is, from the number of open jobs they are assigned to and their capacity. */
export function workloadLevel(openJobs: number, capacity: number): WorkloadLevel {
  if (openJobs > capacity) return "OVER";
  return openJobs === capacity ? "FULL" : "AVAILABLE";
}

/** True when one more open job would take the person past their capacity: the assign picker warns, it never blocks. */
export function assignWouldExceed(openJobs: number, capacity: number): boolean {
  return openJobs + 1 > capacity;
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

/**
 * Saved relative periods (T-1923, D-2031): a saved set keeps a period by name, not by date, so "This month" opens on the
 * right dates whenever it is used. `periodRange` turns a period into the dates for a given India day.
 */
export const SAVED_PERIODS = ["THIS_MONTH", "LAST_MONTH", "LAST_7_DAYS", "LAST_30_DAYS"] as const;
export type SavedPeriod = (typeof SAVED_PERIODS)[number];

export const SAVED_PERIOD_LABEL: Record<SavedPeriod, string> = {
  THIS_MONTH: "This month",
  LAST_MONTH: "Last month",
  LAST_7_DAYS: "Last 7 days",
  LAST_30_DAYS: "Last 30 days",
};

/** The Reports tabs that are not report kinds but can save a filter set (T-1923): the set is stored under the Recruiter report, which opens them all. */
export const SAVED_FILTER_TABS = ["DROPOUTS", "WORKLOAD", "COMPARE"] as const;
export type SavedFilterTab = (typeof SAVED_FILTER_TABS)[number];

/** What a tab's saved set may hold: the search, which relative periods, the chosen recruiters. */
export const SAVED_TAB_FIELDS: Record<SavedFilterTab, { q: boolean; periods: readonly SavedPeriod[]; people: boolean }> = {
  DROPOUTS: { q: false, periods: SAVED_PERIODS, people: false },
  WORKLOAD: { q: true, periods: [], people: false },
  COMPARE: { q: false, periods: ["THIS_MONTH", "LAST_MONTH"], people: true },
};

const pad = (n: number) => String(n).padStart(2, "0");
const iso = (d: Date) => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;

/** The first and last day (`YYYY-MM-DD`) of a saved period, counted back from `today` (an India day, `YYYY-MM-DD`). A month period is the whole month, so THIS_MONTH includes the days still to come (T-2508, D-22508e). */
export function periodRange(period: SavedPeriod, today: string): { from: string; to: string } {
  const [y, m, d] = today.split("-").map(Number) as [number, number, number];
  switch (period) {
    case "THIS_MONTH":
      return { from: `${y}-${pad(m)}-01`, to: iso(new Date(Date.UTC(y, m, 0))) };
    case "LAST_MONTH":
      return { from: iso(new Date(Date.UTC(y, m - 2, 1))), to: iso(new Date(Date.UTC(y, m - 1, 0))) };
    case "LAST_7_DAYS":
      return { from: iso(new Date(Date.UTC(y, m - 1, d - 6))), to: today };
    case "LAST_30_DAYS":
      return { from: iso(new Date(Date.UTC(y, m - 1, d - 29))), to: today };
  }
}

/** The `YYYY-MM` month a THIS_MONTH or LAST_MONTH period means on `today`; null for the others. */
export function periodMonth(period: SavedPeriod, today: string): string | null {
  if (period === "THIS_MONTH") return today.slice(0, 7);
  if (period === "LAST_MONTH") return periodRange(period, today).from.slice(0, 7);
  return null;
}

/** The period whose range is exactly `from` to `to` on `today`, if any: how the screen knows which period to save. */
export function matchPeriod(from: string, to: string, today: string): SavedPeriod | null {
  return (
    SAVED_PERIODS.find((p) => {
      const r = periodRange(p, today);
      return r.from === from && r.to === to;
    }) ?? null
  );
}
