import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api/client";
import { unwrap } from "@/lib/api/errors";
import type { operations } from "@/lib/api/schema";

export type When = NonNullable<NonNullable<operations["InterviewsController_list"]["parameters"]["query"]>["when"]>;

/** First segment of every interviews query key (the module slug, so the Interviews writes refresh these reads too). */
export const INTERVIEWS = "interviews";

/**
 * One page of interviews (`GET /interviews?when=`). Read by the Interviews page and the dashboard card, so it lives here and not in a module's `_components`;
 * its key starts with the slug, so `useScheduleInterview` and `useUpdateInterview` (interviews/_components/queries.ts) invalidate it.
 */
export function useInterviews(when: When, page: number, pageSize: number, enabled = true) {
  return useQuery({
    queryKey: [INTERVIEWS, "list", { when, page, pageSize }],
    queryFn: () => unwrap(api.GET("/interviews", { params: { query: { when, page, pageSize } } })),
    placeholderData: keepPreviousData,
    enabled,
  });
}
