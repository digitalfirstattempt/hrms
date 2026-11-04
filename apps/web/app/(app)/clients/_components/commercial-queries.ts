import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api/client";
import { unwrap } from "@/lib/api/errors";
import type { components } from "@/lib/api/schema";

export type ClientCommercial = components["schemas"]["ClientCommercialResponse"];
export type ClientCommercialSnapshot = components["schemas"]["ClientCommercialSnapshotResponse"];
export type StaffingQuote = components["schemas"]["ClientStaffingQuoteResponse"];
export type SetCommercialBody = components["schemas"]["SetClientCommercialDto"];

/** Under the clients slug, so one invalidation refreshes everything about a client (queries.ts). */
const KEY = ["clients", "commercial"] as const;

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
    queryKey: [...KEY, clientId, "staffing-quote", month],
    queryFn: () => unwrap(api.GET("/clients/{clientId}/commercial-terms/staffing-quote", { params: { path: { clientId }, query: { month } } })),
    enabled,
  });
}

export function useSetCommercial(clientId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: SetCommercialBody) => unwrap(api.PUT("/clients/{clientId}/commercial-terms", { params: { path: { clientId } }, body })),
    // The client's flat fee shows in the list and the sheet too.
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["clients"] }),
  });
}
