import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api/client";
import { unwrap } from "@/lib/api/errors";
import { invalidateClients } from "@/lib/query-keys";
import type { components } from "@/lib/api/schema";

export type BillingMinimum = components["schemas"]["BillingMinimumResponse"];
export type MinimumException = components["schemas"]["MinimumExceptionResponse"];
export type MinimumChange = components["schemas"]["MinimumChangeResponse"];
export type SetMinimumBody = components["schemas"]["SetBillingMinimumDto"];
export type AddExceptionBody = components["schemas"]["AddMinimumExceptionDto"];

/**
 * Under the clients slug, so one invalidation refreshes everything about a client (queries.ts). A change here also
 * moves the staffing quote (same `commercial` segment), so the "Try a month" figures follow.
 */
const KEY = ["clients", "commercial"] as const;
const MINIMUM = (clientId: string) => [...KEY, clientId, "billing-minimum"] as const;

export function useBillingMinimum(clientId: string) {
  return useQuery({
    queryKey: MINIMUM(clientId),
    queryFn: () => unwrap(api.GET("/clients/{clientId}/billing-minimum", { params: { path: { clientId } } })),
  });
}

/** Live exceptions, month by month (`GET .../billing-minimum/exceptions`). */
export function useMinimumExceptions(clientId: string, page: number) {
  return useQuery({
    queryKey: [...MINIMUM(clientId), "exceptions", page],
    queryFn: () => unwrap(api.GET("/clients/{clientId}/billing-minimum/exceptions", { params: { path: { clientId }, query: { page } } })),
    placeholderData: keepPreviousData,
  });
}

/** Every step, newest first; loads only while the history is open. */
export function useMinimumChanges(clientId: string, page: number, enabled: boolean) {
  return useQuery({
    queryKey: [...MINIMUM(clientId), "changes", page],
    queryFn: () => unwrap(api.GET("/clients/{clientId}/billing-minimum/changes", { params: { path: { clientId }, query: { page } } })),
    placeholderData: keepPreviousData,
    enabled,
  });
}

function useRefresh(clientId: string) {
  const queryClient = useQueryClient();
  return () => invalidateClients(queryClient);
}

export function useSetMinimum(clientId: string) {
  const refresh = useRefresh(clientId);
  return useMutation({
    mutationFn: (body: SetMinimumBody) => unwrap(api.PUT("/clients/{clientId}/billing-minimum", { params: { path: { clientId } }, body })),
    onSuccess: refresh,
  });
}

export function useAddException(clientId: string) {
  const refresh = useRefresh(clientId);
  return useMutation({
    mutationFn: (body: AddExceptionBody) => unwrap(api.POST("/clients/{clientId}/billing-minimum/exceptions", { params: { path: { clientId } }, body })),
    onSuccess: refresh,
  });
}

export type MinimumRequest = components["schemas"]["MinimumRequestResponse"];

/** A Manager's requests for month exceptions, newest first (T-1152, D-1126). */
export function useMinimumRequests(clientId: string, page: number) {
  return useQuery({
    queryKey: [...MINIMUM(clientId), "requests", page],
    queryFn: () => unwrap(api.GET("/clients/{clientId}/billing-minimum/requests", { params: { path: { clientId }, query: { page } } })),
    placeholderData: keepPreviousData,
  });
}

export function useRequestException(clientId: string) {
  const refresh = useRefresh(clientId);
  return useMutation({
    mutationFn: (body: AddExceptionBody) => unwrap(api.POST("/clients/{clientId}/billing-minimum/requests", { params: { path: { clientId } }, body })),
    onSuccess: refresh,
  });
}

export function useApproveRequest(clientId: string) {
  const refresh = useRefresh(clientId);
  return useMutation({
    mutationFn: (id: string) => unwrap(api.POST("/clients/{clientId}/billing-minimum/requests/{id}/approve", { params: { path: { clientId, id } }, body: {} })),
    onSuccess: refresh,
  });
}

export function useRejectRequest(clientId: string) {
  const refresh = useRefresh(clientId);
  return useMutation({
    mutationFn: ({ id, reason }: { id: string; reason: string }) =>
      unwrap(api.POST("/clients/{clientId}/billing-minimum/requests/{id}/reject", { params: { path: { clientId, id } }, body: { reason } })),
    onSuccess: refresh,
  });
}

export function useWithdrawRequest(clientId: string) {
  const refresh = useRefresh(clientId);
  return useMutation({
    mutationFn: (id: string) => unwrap(api.POST("/clients/{clientId}/billing-minimum/requests/{id}/withdraw", { params: { path: { clientId, id } } })),
    onSuccess: refresh,
  });
}

export function useCancelException(clientId: string) {
  const refresh = useRefresh(clientId);
  return useMutation({
    mutationFn: ({ id, reason }: { id: string; reason: string }) =>
      unwrap(api.POST("/clients/{clientId}/billing-minimum/exceptions/{id}/cancel", { params: { path: { clientId, id } }, body: { reason } })),
    onSuccess: refresh,
  });
}
