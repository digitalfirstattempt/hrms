import { keepPreviousData, useQueries, useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api/client";
import { unwrap } from "@/lib/api/errors";
import type { components, operations } from "@/lib/api/schema";

type ListQuery = NonNullable<operations["InterviewsController_list"]["parameters"]["query"]>;
export type When = NonNullable<ListQuery["when"]>;
/** A line-up sheet kind (T-1648): Fresh was first scheduled in the range, Rescheduled was moved into it. */
export type Lineup = NonNullable<ListQuery["lineup"]>;
/** The filters the line-up counts take: a `when` tab or an India day range, or one candidate (T-1655). */
export type LineupFilter = Pick<ListQuery, "when" | "from" | "to" | "candidateId">;

/** First segment of every interviews query key (the module slug, so the Interviews writes refresh these reads too). */
export const INTERVIEWS = "interviews";

/**
 * What narrows the list besides `when`: a dashboard-donut `outcome` (T-776), a tracker `result` or Pending (T-2332), an
 * interview `status` or a search (T-2377), an India day range `from` / `to` (a KPI card's week, T-2462), and the
 * attendance `phase` with the Interviews tab's `preAttendance` (T-2470) and the submission's `postInterviewStatus` (T-2469).
 */
export type InterviewListFilter = Pick<ListQuery, "outcome" | "result" | "status" | "q" | "from" | "to" | "phase" | "preAttendance" | "postInterviewStatus">;

/** A post-interview outcome (T-2469, D-22469), as `GET /interviews?postInterviewStatus=` takes it. */
export type PostInterviewFilter = NonNullable<ListQuery["postInterviewStatus"]>;

/** The Lineups KPI numbers and the period before (`GET /interviews/counts`, T-2462). */
export type InterviewCounts = components["schemas"]["InterviewCountsResponse"];

/** The line-up counts of a filter (`GET /interviews/lineup`), with the range before for a day range (T-2462). */
export type LineupCountsData = components["schemas"]["InterviewLineupResponse"];

/**
 * One page of interviews (`GET /interviews?when=`, narrowed by `filter`). A status tab of the Lineups list is read inside the
 * time choice (T-2395): pass `when` with it, as the counts do. Read by the Interviews page and the dashboard card, so it lives here and not in a module's `_components`;
 * its key starts with the slug, so `useScheduleInterview` and `useUpdateInterview` (interviews/_components/queries.ts) invalidate it.
 */
export function useInterviews(when: When | undefined, page: number, pageSize: number, enabled = true, filter: InterviewListFilter = {}) {
  return useQuery({
    queryKey: [INTERVIEWS, "list", { when, page, pageSize, ...filter }],
    queryFn: () => unwrap(api.GET("/interviews", { params: { query: { when, page, pageSize, ...filter } } })),
    placeholderData: keepPreviousData,
    enabled,
  });
}

/** One count to read: the list filters whose `total` is wanted. */
export type InterviewTotalFilter = InterviewListFilter & Pick<ListQuery, "when">;

/** The request of one count: the filter with a one-row page, so no list is read to count it. */
export function totalQuery(filter: InterviewTotalFilter): ListQuery {
  return { ...filter, page: 1, pageSize: 1 };
}

/**
 * How many interviews match each filter, in the order given (T-2377, D-22377): the `total` of a one-row page of
 * `GET /interviews`. `total` is `undefined` while loading or after a failed read; `error` marks the failed read. One
 * request per filter: only the status-tab pills use it (the KPI cards read `useInterviewCounts`, T-2462); keep it short.
 */
export function useInterviewTotals(filters: readonly InterviewTotalFilter[], enabled = true): { total: number | undefined; error: boolean }[] {
  const results = useQueries({
    queries: filters.map((filter) => ({
      queryKey: [INTERVIEWS, "total", filter],
      queryFn: () => unwrap(api.GET("/interviews", { params: { query: totalQuery(filter) } })),
      placeholderData: keepPreviousData,
      enabled,
    })),
  });
  return results.map((result) => ({ total: result.data?.total, error: result.isError }));
}

/**
 * The six Lineups KPI numbers in one call (T-2462): each the total of the list its card opens, under the caller's scope,
 * with yesterday or last week for the change line. Replaces four one-row list reads (T-2377a).
 */
export function useInterviewCounts(enabled = true) {
  return useQuery({
    queryKey: [INTERVIEWS, "counts"],
    queryFn: () => unwrap(api.GET("/interviews/counts")),
    enabled,
  });
}

/** Fresh, Rescheduled and Total line-ups for the same filters as the list (`GET /interviews/lineup`, T-1648, T-1723). */
export function useLineupCounts(filter: LineupFilter, enabled = true) {
  return useQuery({
    queryKey: [INTERVIEWS, "lineup", filter],
    queryFn: () => unwrap(api.GET("/interviews/lineup", { params: { query: filter } })),
    placeholderData: keepPreviousData,
    enabled,
  });
}

/**
 * One page of the line-up sheet (T-1714): `GET /interviews?lineup=&from=&to=`, the rows the counts count, narrowed to one
 * post-interview outcome when `postInterviewStatus` is given (T-2469).
 */
export function lineupSheetQuery(lineup: Lineup, from: string, to: string, page: number, pageSize: number, postInterviewStatus?: PostInterviewFilter): ListQuery {
  return { lineup, from, to, page, pageSize, ...(postInterviewStatus ? { postInterviewStatus } : {}) };
}

export function useLineupSheet(lineup: Lineup, from: string, to: string, page: number, pageSize: number, enabled = true, postInterviewStatus?: PostInterviewFilter) {
  const query = lineupSheetQuery(lineup, from, to, page, pageSize, postInterviewStatus);
  return useQuery({
    queryKey: [INTERVIEWS, "list", query],
    queryFn: () => unwrap(api.GET("/interviews", { params: { query } })),
    placeholderData: keepPreviousData,
    enabled,
  });
}

/** What the line-up breakdown groups by (T-1752, T-2060): recruiter, client, job, India day or week. */
export type LineupBreakdownBy = operations["InterviewsController_lineupBreakdown"]["parameters"]["query"]["by"];

/** The line-up counts grouped by `by` for an India day range (`GET /interviews/lineup/breakdown`, T-2060); the rows add up to `useLineupCounts`. */
export function useLineupBreakdown(by: LineupBreakdownBy, from: string, to: string, enabled = true) {
  return useQuery({
    queryKey: [INTERVIEWS, "lineup", "breakdown", { by, from, to }],
    queryFn: () => unwrap(api.GET("/interviews/lineup/breakdown", { params: { query: { by, from, to } } })),
    placeholderData: keepPreviousData,
    enabled,
  });
}
