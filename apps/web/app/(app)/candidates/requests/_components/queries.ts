import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api/client";
import { unwrap } from "@/lib/api/errors";
import type { components, operations } from "@/lib/api/schema";
import { invalidateStageDependents } from "@/lib/query-keys";

export type StageRequest = components["schemas"]["StageRequestResponse"];

export type StageRequestListParams = NonNullable<operations["StageRequestsController_list"]["parameters"]["query"]>;

/** The module slug, so one invalidation refreshes the board and the requests list together. */
const CANDIDATES = ["candidates"] as const;

/** One page of stage-change requests in the caller's scope (`GET /stage-change-requests`). */
export function useStageRequests(params: StageRequestListParams) {
  return useQuery({
    queryKey: [...CANDIDATES, "requests", params],
    queryFn: () => unwrap(api.GET("/stage-change-requests", { params: { query: params } })),
    placeholderData: keepPreviousData,
  });
}

export type StageRequestAction = "approve" | "reject" | "cancel";

/** Approves, rejects or cancels one request. An approval moves the stage, so the lists that show a stage refresh too. */
export function useChangeStageRequest() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, action, note }: { id: string; action: StageRequestAction; note: string }) => {
      const params = { path: { id } };
      if (action === "reject") return unwrap(api.POST("/stage-change-requests/{id}/reject", { params, body: { note } }));
      if (action === "approve") return unwrap(api.POST("/stage-change-requests/{id}/approve", { params, body: { note: note || null } }));
      return unwrap(api.POST("/stage-change-requests/{id}/cancel", { params, body: { note: note || null } }));
    },
    onSettled: () => {
      invalidateStageDependents(queryClient);
      return queryClient.invalidateQueries({ queryKey: CANDIDATES });
    },
  });
}
