import type { InterviewOutcome } from "@fa/shared";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api/client";
import { unwrap } from "@/lib/api/errors";
import type { operations } from "@/lib/api/schema";

export type When = NonNullable<NonNullable<operations["InterviewsController_list"]["parameters"]["query"]>["when"]>;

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

/** Fresh, Rescheduled and Total line-ups for the same `when` as the list (`GET /interviews/lineup`, T-1648, T-1723). */
export function useLineupCounts(when: When, enabled = true) {
  return useQuery({
    queryKey: [INTERVIEWS, "lineup", { when }],
    queryFn: () => unwrap(api.GET("/interviews/lineup", { params: { query: { when } } })),
    placeholderData: keepPreviousData,
    enabled,
  });
}
