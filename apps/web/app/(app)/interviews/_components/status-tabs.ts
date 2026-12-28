import {
  INTERVIEW_DISPLAY_STATUS_LABEL,
  INTERVIEW_RESULT_FILTERS,
  INTERVIEW_RESULT_FILTER_LABEL,
  INTERVIEW_RESULT_SELECTED_LABEL,
  INTERVIEW_STATUSES,
  INTERVIEW_STATUS_LABEL,
  INTERVIEW_TAB_STATUSES,
  type InterviewResultFilter,
  type InterviewStatus,
  type InterviewTabStatus,
} from "@fa/shared";
import type { StatusTab } from "@/components/patterns/status-tabs";
import type { InterviewListFilter, InterviewTotalFilter, When } from "@/lib/interviews";
import { mondayOf, shiftDay } from "@/lib/datetime";
import { listParamsUrl, type ParamChanges } from "@/lib/list-params";

/**
 * The `?status=` of the Interviews list (T-2377, D-22377): a tab of the Interviews tab (Scheduled, Rescheduled, Not
 * attended, T-2470, Cancelled, T-2560), or a value a KPI card or an older link opens (the interview status Completed, or
 * a tracker result such as Selected or Pending, T-2332). The lists are in `@fa/shared`; one key holds any of them.
 */
export type LineupStatus = InterviewStatus | InterviewResultFilter | InterviewTabStatus;

/**
 * The tabs after "All" (T-2470, D-22469): only rounds before attendance, as the Excel INTERVIEWS sheet has them.
 * Attended rounds leave the Interviews tab for the Day sheet (and the Lineups page, T-2471). Cancelled (T-2560, D-22560)
 * is the candidates with only cancelled rounds, who can be booked again; it is not part of "All".
 */
export const LINEUP_STATUSES = INTERVIEW_TAB_STATUSES;

/** "All" plus six statuses stay in the row; the rest fold into "More +n" (PT-5). */
export const MAX_VISIBLE_TABS = 7;

/**
 * The statuses whose count is read: the ones in the row. Each is the `total` of a one-row page under the table's
 * filters; the tabs under More get a count only while they are open (the list's own `total`).
 */
export const COUNTED_STATUSES: readonly LineupStatus[] = LINEUP_STATUSES.slice(0, MAX_VISIBLE_TABS - 1);

/** The Lineups KPI cards (T-2462), in order: the keys of `GET /interviews/counts`. */
export const INTERVIEW_KPIS = ["today", "thisWeek", "upcoming", "pending", "selected", "noShow"] as const;
export type InterviewKpi = (typeof INTERVIEW_KPIS)[number];

/**
 * The view a KPI card opens on India day `today` (T-2462, D-22462): the list whose total the API counts for it
 * (`interviewCountQueries`). Today the Today list, This week the week calendar, Upcoming the default list, Pending the
 * Past list's Pending tab, Selected and No show that tab of the Past list narrowed to this week (Monday to Sunday).
 */
export function interviewKpiHref(kpi: InterviewKpi, today: string, pathname = "/interviews"): string {
  const monday = mondayOf(today);
  const week = `from=${monday}&to=${shiftDay(monday, 6)}`;
  switch (kpi) {
    case "today":
      return `${pathname}?when=TODAY`;
    case "thisWeek":
      return `${pathname}?when=WEEK`;
    case "upcoming":
      return pathname;
    case "pending":
      return `${pathname}?when=PAST&status=PENDING`;
    case "selected":
      return `${pathname}?when=PAST&status=SELECTED&${week}`;
    case "noShow":
      return `${pathname}?when=PAST&status=NO_SHOW&${week}`;
  }
}

const isTab = (value: string): value is InterviewTabStatus => (INTERVIEW_TAB_STATUSES as readonly string[]).includes(value);
const isStatus = (value: string): value is InterviewStatus => (INTERVIEW_STATUSES as readonly string[]).includes(value);
const isResult = (value: string): value is InterviewResultFilter => (INTERVIEW_RESULT_FILTERS as readonly string[]).includes(value);

/**
 * The name of a status under the time choice. In the Past list a Scheduled round is over with no result, so its tab reads
 * "No result": its rows are Pending, or Not recorded once the candidate joined or was dropped (T-2508). Selected is the
 * round's result, apart from "Candidate selected" on the dashboard (D-22508d).
 */
export function lineupStatusLabel(status: LineupStatus, when?: When): string {
  if (status === "SCHEDULED" && when === "PAST") return "No result";
  if (status === "SELECTED") return INTERVIEW_RESULT_SELECTED_LABEL;
  if (isTab(status)) return INTERVIEW_DISPLAY_STATUS_LABEL[status];
  return isStatus(status) ? INTERVIEW_STATUS_LABEL[status] : INTERVIEW_RESULT_FILTER_LABEL[status];
}

/**
 * True for a `?status=` that is not a tab (T-2470): a KPI card's Selected or Pending, or an older link's Completed. The list then shows a "Showing" chip with Clear, since no tab is open.
 */
export function isOffTabStatus(status: LineupStatus | undefined): status is Exclude<LineupStatus, InterviewTabStatus> {
  return status !== undefined && !isTab(status);
}

/**
 * The open status tab from the URL: `?status=`, or the older `?result=` (T-2332 links and bookmarks) when `status` is
 * absent or not a known value. Anything else is "All" (`undefined`).
 */
export function readLineupStatus(search: { get(key: string): string | null }): LineupStatus | undefined {
  const status = search.get("status") ?? "";
  if (isTab(status) || isStatus(status) || isResult(status)) return status;
  const result = search.get("result") ?? "";
  return isResult(result) ? result : undefined;
}

/** The URL change that turns an older `?result=` link into `?status=`; `null` when the URL has no `result` key. */
export function legacyResultChanges(search: { get(key: string): string | null }): ParamChanges | null {
  if (search.get("result") === null) return null;
  return { result: null, status: readLineupStatus(search) ?? null };
}

/**
 * How a `?status=` reads the API (T-2470). "All" and every tab are rounds before attendance (`phase=PRE_ATTENDANCE`),
 * a tab adds `preAttendance` (Cancelled without the phase, which has no cancelled round, T-2560); Pending is a Scheduled round, so it keeps the phase. A value off the tabs (a KPI card's
 * Selected, an older link's Completed) reads its own status or result without the phase, so its card's count and the
 * list agree (D-22462). "All" of Today is every round not cancelled, attended ones included (`outcome=ALL`), so the list,
 * its tab, the Today card and the dashboard tile are one number (T-2508, D-22508d). A dashboard `?outcome=` counts
 * attended rounds too, so "All" under one has no phase either and lists exactly the rounds the dashboard counted (T-2507).
 */
export function lineupStatusQuery(
  status: LineupStatus | undefined,
  when: When,
  outcome?: InterviewListFilter["outcome"],
): Pick<InterviewListFilter, "status" | "result" | "phase" | "preAttendance" | "outcome"> {
  if (status === undefined) {
    if (outcome) return { outcome };
    return when === "TODAY" ? { outcome: "ALL" } : { phase: "PRE_ATTENDANCE" };
  }
  if (status === "CANCELLED") return { preAttendance: status };
  if (isTab(status)) return { phase: "PRE_ATTENDANCE", preAttendance: status };
  if (status === "PENDING") return { phase: "PRE_ATTENDANCE", result: status };
  return isStatus(status) ? { status } : { result: status };
}

/**
 * The counts to read, in a fixed order: first "All", then each counted status. Every count takes the filters of the
 * table (T-2395): the time choice (`when`) and `base` (search, dashboard outcome), so a tab's count is the number of
 * rows that tab lists.
 */
export function lineupTotalFilters(when: When, base: Pick<InterviewListFilter, "q" | "outcome" | "from" | "to"> = {}): InterviewTotalFilter[] {
  return [undefined, ...COUNTED_STATUSES].map((status) => ({ ...base, when, ...lineupStatusQuery(status, when, base.outcome) }));
}

/**
 * The count on "All" (T-2395): the number of rows the list returns with no status under the table's filters. While
 * "All" is open that is the list's own `total`, so the tab can never disagree with the rows below it; on a status tab
 * (or while the list loads) it is the count read for "All".
 */
export function lineupAllCount(status: LineupStatus | undefined, listTotal: number | undefined, read: number | undefined): number | undefined {
  return status === undefined && listTotal !== undefined ? listTotal : read;
}

/** The totals read for `lineupTotalFilters`, by tab: `all` and each counted status; a count still loading or failed is left out. */
export function lineupCounts(totals: readonly (number | undefined)[]): { all: number | undefined; byStatus: Partial<Record<LineupStatus, number>> } {
  const byStatus: Partial<Record<LineupStatus, number>> = {};
  COUNTED_STATUSES.forEach((status, i) => {
    const total = totals[i + 1];
    if (total !== undefined) byStatus[status] = total;
  });
  return { all: totals[0], byStatus };
}

/** The address of a status tab from the current URL: sets `?status=`, back to page 1, every other key kept. */
export function lineupStatusHref(pathname: string, search: URLSearchParams, status: LineupStatus): string {
  return listParamsUrl(pathname, search, { status, result: null, page: null });
}

/**
 * The tab row after "All". `counts` holds what was read; a status with no count shows no pill. The open tab falls back
 * to `openTotal`, the total of the list on screen, so a tab under More shows its count while it is open.
 */
export function lineupStatusTabs(
  counts: Partial<Record<LineupStatus, number>>,
  when: When,
  open?: { status: LineupStatus | undefined; total: number | undefined },
): StatusTab[] {
  return LINEUP_STATUSES.map((status) => ({
    value: status,
    label: lineupStatusLabel(status, when),
    count: counts[status] ?? (open && open.status === status ? open.total : undefined),
  }));
}
