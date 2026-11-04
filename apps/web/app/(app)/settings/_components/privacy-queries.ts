import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { PrivacyRequestStatus } from "@fa/shared";
import { api } from "@/lib/api/client";
import { unwrap } from "@/lib/api/errors";
import type { components } from "@/lib/api/schema";

export type PrivacyRequest = components["schemas"]["PrivacyRequestResponse"];
export type PrivacyReviewRow = components["schemas"]["PrivacyReviewResponse"];

/** Every key starts with the slug, so one invalidation refreshes the queue and the review list. */
const PRIVACY = "privacy";

/** The Owner's queue of data subject requests, due soonest first (`GET /privacy/requests`, T-839). */
export function usePrivacyRequests(status: PrivacyRequestStatus | undefined, page: number) {
  return useQuery({
    queryKey: [PRIVACY, "requests", status ?? "all", page],
    queryFn: () => unwrap(api.GET("/privacy/requests", { params: { query: { status, page } } })),
    placeholderData: keepPreviousData,
  });
}

/** Active candidates nobody has touched for the review period (`GET /privacy/review`). */
export function usePrivacyReview(page: number) {
  return useQuery({
    queryKey: [PRIVACY, "review", page],
    queryFn: () => unwrap(api.GET("/privacy/review", { params: { query: { page } } })),
    placeholderData: keepPreviousData,
  });
}

/** Completes (`complete`) or declines (`reject`) a request. An erasure blanks the candidate in the same step. */
export function useResolvePrivacyRequest() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, action, note }: { id: string; action: "complete" | "reject"; note: string | null }) =>
      unwrap(
        api.POST(action === "complete" ? "/privacy/requests/{id}/complete" : "/privacy/requests/{id}/reject", {
          params: { path: { id } },
          body: { note },
        }),
      ),
    onSuccess: () => Promise.all([queryClient.invalidateQueries({ queryKey: [PRIVACY] }), queryClient.invalidateQueries({ queryKey: ["candidates"] })]),
  });
}

/** The copy of a candidate's data for an access request (`GET /privacy/requests/:id/export`). */
export function exportPrivacyData(id: string) {
  return unwrap(api.GET("/privacy/requests/{id}/export", { params: { path: { id } } }));
}
