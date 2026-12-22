import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api/client";
import { unwrap } from "@/lib/api/errors";
import { invalidateClients } from "@/lib/query-keys";
import type { components } from "@/lib/api/schema";

export type ClientCommercial = components["schemas"]["ClientCommercialResponse"];
export type ClientCommercialSnapshot = components["schemas"]["ClientCommercialSnapshotResponse"];
export type StaffingQuote = components["schemas"]["ClientStaffingQuoteResponse"];
export type SetCommercialBody = components["schemas"]["SetClientCommercialDto"];

/** Under the clients slug, so one invalidation refreshes everything about a client (queries.ts). */
const KEY = ["clients", "commercial"] as const;
/** Every month of a client's staffing quote; a site rate change refreshes it (T-2111). */
export const staffingQuoteKey = (clientId: string) => [...KEY, clientId, "staffing-quote"] as const;

/** One client's commercial terms (`GET /clients/:clientId/commercial-terms`, T-893). */
export function useClientCommercial(clientId: string) {
  return useQuery({
    queryKey: [...KEY, clientId],
    queryFn: () => unwrap(api.GET("/clients/{clientId}/commercial-terms", { params: { path: { clientId } } })),
  });
}

/** Every saved version of the terms, newest first; loads only while the history is open. */
export function useCommercialHistory(clientId: string, page: number, enabled: boolean) {
  return useQuery({
    queryKey: [...KEY, clientId, "history", page],
    queryFn: () => unwrap(api.GET("/clients/{clientId}/commercial-terms/history", { params: { path: { clientId }, query: { page } } })),
    placeholderData: keepPreviousData,
    enabled,
  });
}

/** What the saved staffing terms charge for one month (`GET .../staffing-quote`, T-894); loads only for a staffing model. */
export function useStaffingQuote(clientId: string, month: string, enabled: boolean) {
  return useQuery({
    queryKey: [...staffingQuoteKey(clientId), month],
    queryFn: () => unwrap(api.GET("/clients/{clientId}/commercial-terms/staffing-quote", { params: { path: { clientId }, query: { month } } })),
    enabled,
  });
}

export function useSetCommercial(clientId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: SetCommercialBody) => unwrap(api.PUT("/clients/{clientId}/commercial-terms", { params: { path: { clientId } }, body })),
    // The client's flat fee shows in the list and the sheet too.
    onSuccess: () => invalidateClients(queryClient),
  });
}

export type FeeRevision = components["schemas"]["FeeRevisionResponse"];
export type RequestRevisionBody = components["schemas"]["CreateFeeRevisionDto"];

/** A client's dated fee revisions, newest effective date first (`GET .../fee-revisions`, T-895). */
export function useFeeRevisions(clientId: string, page: number) {
  return useQuery({
    queryKey: [...KEY, clientId, "revisions", page],
    queryFn: () => unwrap(api.GET("/clients/{clientId}/fee-revisions", { params: { path: { clientId }, query: { page } } })),
    placeholderData: keepPreviousData,
  });
}

/** Ask for new terms from a day (Owner and Manager). The terms only change once it is approved. */
export function useRequestRevision(clientId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: RequestRevisionBody) => unwrap(api.POST("/clients/{clientId}/fee-revisions", { params: { path: { clientId } }, body })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [...KEY, clientId] }),
  });
}

export type RevisionDecision = { action: "approve" } | { action: "reject"; note: string } | { action: "cancel" };

/** Approve, reject or cancel one waiting revision. An approval that starts today also changes the live terms. */
export function useDecideRevision(clientId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, decision }: { id: string; decision: RevisionDecision }) => {
      const params = { path: { clientId, id } };
      if (decision.action === "approve") return unwrap(api.POST("/clients/{clientId}/fee-revisions/{id}/approve", { params, body: {} }));
      if (decision.action === "reject") return unwrap(api.POST("/clients/{clientId}/fee-revisions/{id}/reject", { params, body: { note: decision.note } }));
      return unwrap(api.POST("/clients/{clientId}/fee-revisions/{id}/cancel", { params }));
    },
    onSuccess: () => invalidateClients(queryClient),
  });
}
