import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api/client";
import { unwrap } from "@/lib/api/errors";
import type { components, operations } from "@/lib/api/schema";
import { invalidateStageDependents } from "@/lib/query-keys";

/** The Lineups filters (T-2471, T-2480): search, page, and the API's optional client, job, outcome, stage and Billed filters. */
export type LineupsParams = NonNullable<operations["SubmissionsController_lineups"]["parameters"]["query"]>;
export type SetPostInterviewStatusBody = components["schemas"]["SetPostInterviewStatusDto"];

/** Every Lineups key starts with the module slug, so one invalidation refreshes the page after any row action. */
const LINEUPS = ["lineups"] as const;

/** One page of Lineups in the caller's scope (`GET /submissions/lineups`, T-2471). */
export function useLineups(params: LineupsParams) {
  return useQuery({
    queryKey: [...LINEUPS, params],
    queryFn: () => unwrap(api.GET("/submissions/lineups", { params: { query: params } })),
    placeholderData: keepPreviousData,
  });
}

/**
 * Sets the post-interview outcome by hand (`POST /submissions/:id/post-interview-status`, T-2469a): HR select,
 * Shortlisted, Shared with client or a correction, with an optional reason. Refreshes Lineups, the interviews pages
 * (their outcome badge and filter read the same column) and the candidate's submissions and history (T-2504).
 */
export function useSetPostInterviewStatus() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, body }: { id: string; body: SetPostInterviewStatusBody }) =>
      unwrap(api.POST("/submissions/{id}/post-interview-status", { params: { path: { id } }, body })),
    onSuccess: () => invalidateStageDependents(queryClient),
  });
}
