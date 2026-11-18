import type { InterviewOutcome } from "@fa/shared";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api/client";
import { unwrap } from "@/lib/api/errors";
import type { operations } from "@/lib/api/schema";

type ListQuery = NonNullable<operations["InterviewsController_list"]["parameters"]["query"]>;
export type When = NonNullable<ListQuery["when"]>;
/** A line-up sheet kind (T-1648): Fresh was first scheduled in the range, Rescheduled was moved into it. */
export type Lineup = NonNullable<ListQuery["lineup"]>;
/** The filters the line-up counts take: a `when` tab or an India day range, or one candidate (T-1655). */
export type LineupFilter = Pick<ListQuery, "when" | "from" | "to" | "candidateId">;

/** First segment of every interviews query key (the module slug, so the Interviews writes refresh these reads too). */
export const INTERVIEWS = "interviews";

/**
 * One page of interviews (`GET /interviews?when=`, narrowed to one dashboard-donut `outcome` when given, T-776). Read by the Interviews page and the dashboard card, so it lives here and not in a module's `_components`;
 * its key starts with the slug, so `useScheduleInterview` and `useUpdateInterview` (interviews/_components/queries.ts) invalidate it.
 */
export function useInterviews(when: When, page: number, pageSize: number, enabled = true, outcome?: InterviewOutcome) {
  return useQuery({
    queryKey: [INTERVIEWS, "list", { when, page, pageSize, outcome }],
    queryFn: () => unwrap(api.GET("/interviews", { params: { query: { when, page, pageSize, outcome } } })),
    placeholderData: keepPreviousData,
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

/** One page of the line-up sheet (T-1714): `GET /interviews?lineup=&from=&to=`, the rows the counts count. */
export function useLineupSheet(lineup: Lineup, from: string, to: string, page: number, pageSize: number, enabled = true) {
  return useQuery({
    queryKey: [INTERVIEWS, "list", { lineup, from, to, page, pageSize }],
    queryFn: () => unwrap(api.GET("/interviews", { params: { query: { lineup, from, to, page, pageSize } } })),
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
