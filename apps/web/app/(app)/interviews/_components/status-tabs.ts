import {
  INTERVIEW_RESULT_FILTERS,
  INTERVIEW_RESULT_FILTER_LABEL,
  INTERVIEW_STATUSES,
  INTERVIEW_STATUS_LABEL,
  type InterviewResultFilter,
  type InterviewStatus,
} from "@fa/shared";
import type { StatusTab } from "@/components/patterns/status-tabs";
import type { InterviewListFilter, InterviewTotalFilter, When } from "@/lib/interviews";
import { isDay, mondayOf, shiftDay } from "@/lib/datetime";
import { listParamsUrl, type ParamChanges } from "@/lib/list-params";

/**
 * One status tab of the Lineups list (T-2377, D-22377): an interview status (Scheduled, Completed, No show, Cancelled)
 * or a tracker result (Selected, Rejected, Hold, Not interested, and Pending, T-2332). Both lists are in `@fa/shared`
 * and share no value, so one `?status=` key holds either.
 */
export type LineupStatus = InterviewStatus | InterviewResultFilter;

/** The tabs after "All", in pipeline order: booked, waiting for a result, held, then each result, then called off. */
export const LINEUP_STATUSES = [
  "SCHEDULED",
  "PENDING",
  "COMPLETED",
  "NO_SHOW",
  "SELECTED",
  "REJECTED",
  "HOLD",
  "NOT_INTERESTED",
  "CANCELLED",
] as const satisfies readonly LineupStatus[];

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

const isStatus = (value: string): value is InterviewStatus => (INTERVIEW_STATUSES as readonly string[]).includes(value);
const isResult = (value: string): value is InterviewResultFilter => (INTERVIEW_RESULT_FILTERS as readonly string[]).includes(value);

export function lineupStatusLabel(status: LineupStatus): string {
  return isStatus(status) ? INTERVIEW_STATUS_LABEL[status] : INTERVIEW_RESULT_FILTER_LABEL[status];
}

/**
 * The open status tab from the URL: `?status=`, or the older `?result=` (T-2332 links and bookmarks) when `status` is
 * absent or not a known value. Anything else is "All" (`undefined`).
 */
export function readLineupStatus(search: { get(key: string): string | null }): LineupStatus | undefined {
  const status = search.get("status") ?? "";
  if (isStatus(status) || isResult(status)) return status;
  const result = search.get("result") ?? "";
  return isResult(result) ? result : undefined;
}

/**
 * The India day range a list is narrowed to (`?from=&to=`, a KPI card's week, T-2462): both must be days and `to` not
 * before `from`, else the list has no range.
 */
export function readListRange(search: { get(key: string): string | null }): { from: string; to: string } | undefined {
  const from = search.get("from") ?? "";
  const to = search.get("to") ?? "";
  return isDay(from) && isDay(to) && to >= from ? { from, to } : undefined;
}

/** The URL change that turns an older `?result=` link into `?status=`; `null` when the URL has no `result` key. */
export function legacyResultChanges(search: { get(key: string): string | null }): ParamChanges | null {
  if (search.get("result") === null) return null;
  return { result: null, status: readLineupStatus(search) ?? null };
}

/** How a tab reads the API: an interview status goes in `status`, a result or Pending in `result`; "All" adds nothing. */
export function lineupStatusQuery(status: LineupStatus | undefined): Pick<InterviewListFilter, "status" | "result"> {
  if (status === undefined) return {};
  return isStatus(status) ? { status } : { result: status };
}

/**
 * The counts to read, in a fixed order: first "All", then each counted status. Every count takes the filters of the
 * table (T-2395): the time choice (`when`) and `base` (search, dashboard outcome), so a tab's count is the number of
 * rows that tab lists.
 */
export function lineupTotalFilters(when: When, base: Pick<InterviewListFilter, "q" | "outcome" | "from" | "to"> = {}): InterviewTotalFilter[] {
  return [{ ...base, when }, ...COUNTED_STATUSES.map((status) => ({ ...base, when, ...lineupStatusQuery(status) }))];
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
  open?: { status: LineupStatus | undefined; total: number | undefined },
): StatusTab[] {
  return LINEUP_STATUSES.map((status) => ({
    value: status,
    label: lineupStatusLabel(status),
    count: counts[status] ?? (open && open.status === status ? open.total : undefined),
  }));
}
