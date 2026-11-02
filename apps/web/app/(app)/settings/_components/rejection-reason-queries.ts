import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api/client";
import { unwrap } from "@/lib/api/errors";
import type { components } from "@/lib/api/schema";

export type RejectionReason = components["schemas"]["RejectionReasonResponse"];
export type RejectionReasonInput = components["schemas"]["CreateRejectionReasonDto"];

/** Every key starts with the slug, so one invalidation refreshes the list and the counts. */
const REASONS = "rejection-reasons";

/** One page of the pick list (`GET /rejection-reasons`). The move dialog asks for the whole catalog (at most 50). */
export function useRejectionReasons(page: number, pageSize: number, enabled = true) {
  return useQuery({
    queryKey: [REASONS, "list", page, pageSize],
    queryFn: () => unwrap(api.GET("/rejection-reasons", { params: { query: { page, pageSize } } })),
    placeholderData: keepPreviousData,
    enabled,
  });
}

/** Dropped candidates per reason, in the caller's scope. */
export function useRejectionAnalytics() {
  return useQuery({
    queryKey: [REASONS, "analytics"],
    queryFn: () => unwrap(api.GET("/rejection-reasons/analytics", { params: { query: {} } })),
  });
}

export function useCreateRejectionReason() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: RejectionReasonInput) => unwrap(api.POST("/rejection-reasons", { body })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [REASONS] }),
  });
}

export function useUpdateRejectionReason() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, body }: { id: string; body: RejectionReasonInput }) =>
      unwrap(api.PATCH("/rejection-reasons/{id}", { params: { path: { id } }, body })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [REASONS] }),
  });
}

export function useArchiveRejectionReason() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => unwrap(api.POST("/rejection-reasons/{id}/archive", { params: { path: { id } } })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [REASONS] }),
  });
}
