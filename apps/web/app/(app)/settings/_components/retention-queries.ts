import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { RetentionClass } from "@fa/shared";
import { api } from "@/lib/api/client";
import { unwrap } from "@/lib/api/errors";
import type { components } from "@/lib/api/schema";

export type RetentionPolicy = components["schemas"]["RetentionPolicyResponse"];
export type RetentionRun = components["schemas"]["RetentionRunResponse"];

/** Every key starts with the slug, so one invalidation refreshes the policies and the history. */
const RETENTION = "retention";

/** Each data class with its keep time and how many rows a purge would delete now (`GET /retention/policies`, T-869). */
export function useRetentionPolicies() {
  return useQuery({
    queryKey: [RETENTION, "policies"],
    queryFn: () => unwrap(api.GET("/retention/policies")),
  });
}

/** Purges that deleted rows, newest first (`GET /retention/runs`). */
export function useRetentionRuns(page: number, pageSize: number) {
  return useQuery({
    queryKey: [RETENTION, "runs", page, pageSize],
    queryFn: () => unwrap(api.GET("/retention/runs", { params: { query: { page, pageSize } } })),
    placeholderData: keepPreviousData,
  });
}

export function useSetRetentionPolicy() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ dataClass, days }: { dataClass: RetentionClass; days: number }) =>
      unwrap(api.PUT("/retention/policies/{dataClass}", { params: { path: { dataClass } }, body: { days } })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [RETENTION] }),
  });
}

/** The Owner's "delete expired data now" (`POST /retention/purge`). */
export function usePurgeExpired() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => unwrap(api.POST("/retention/purge")),
    // A purge can remove webhook deliveries, so the integrations' waiting and failed counts and delivery logs are refetched too (T-988).
    onSuccess: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: [RETENTION] }),
        queryClient.invalidateQueries({ queryKey: ["integrations"] }),
      ]),
  });
}
