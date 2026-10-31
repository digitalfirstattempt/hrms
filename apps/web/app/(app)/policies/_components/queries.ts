import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api/client";
import { unwrap } from "@/lib/api/errors";
import type { components, operations } from "@/lib/api/schema";

export type Policy = components["schemas"]["PolicyResponse"];
export type PolicyChange = components["schemas"]["PolicyChangeResponse"];
export type PolicyListParams = NonNullable<operations["PoliciesController_list"]["parameters"]["query"]>;

const POLICIES = "policies";

/** One page of the live policies (`GET /policies`), A to Z. */
export function usePolicies(params: PolicyListParams) {
  return useQuery({
    queryKey: [POLICIES, "list", params],
    queryFn: () => unwrap(api.GET("/policies", { params: { query: params } })),
    placeholderData: keepPreviousData,
  });
}

export function usePublishPolicy() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: components["schemas"]["CreatePolicyDto"]) => unwrap(api.POST("/policies", { body })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [POLICIES] }),
  });
}

/** Publishes the next version (`PATCH /policies/{id}`); the body carries the version that was edited. */
export function useRevisePolicy(id: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: components["schemas"]["RevisePolicyDto"]) => unwrap(api.PATCH("/policies/{id}", { params: { path: { id } }, body })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [POLICIES] }),
  });
}

/** "I have read" for the version on screen (`POST /policies/{id}/acknowledge`). */
export function useAcknowledgePolicy() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, version }: { id: string; version: number }) =>
      unwrap(api.POST("/policies/{id}/acknowledge", { params: { path: { id } }, body: { version } })),
    // A 409 means a newer version was published: reload so the new text shows.
    onSettled: () => queryClient.invalidateQueries({ queryKey: [POLICIES] }),
  });
}

export function useArchivePolicy() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => unwrap(api.POST("/policies/{id}/archive", { params: { path: { id } } })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [POLICIES] }),
  });
}

/** The people in the caller's scope who have not acknowledged the current version (Owner and Managers). */
export function usePolicyPending(id: string, page: number) {
  return useQuery({
    // Starts with the slug, so an acknowledgement or a revision refreshes the list.
    queryKey: [POLICIES, "pending", id, page],
    queryFn: () => unwrap(api.GET("/policies/{id}/pending", { params: { path: { id }, query: { page } } })),
    placeholderData: keepPreviousData,
  });
}

/** One page of a policy's version log, newest first (Owner and Managers). */
export function usePolicyChanges(id: string, page: number) {
  return useQuery({
    queryKey: [POLICIES, "changes", id, page],
    queryFn: () => unwrap(api.GET("/policies/{id}/changes", { params: { path: { id }, query: { page } } })),
    placeholderData: keepPreviousData,
  });
}
