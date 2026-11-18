import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api/client";
import { unwrap } from "@/lib/api/errors";
import type { components } from "@/lib/api/schema";
import { staffingQuoteKey } from "./commercial-queries";

export type SiteBilling = components["schemas"]["SiteBillingResponse"];
export type SiteBillingChange = components["schemas"]["SiteBillingChangeResponse"];
export type SetSiteBillingBody = components["schemas"]["SetSiteBillingDto"];

/** Under the clients slug, so one invalidation refreshes everything about a client (queries.ts). */
const KEY = ["clients", "site-billing"] as const;
const SITE_BILLING = (clientId: string) => [...KEY, clientId] as const;

export function useSiteBilling(clientId: string) {
  return useQuery({
    queryKey: SITE_BILLING(clientId),
    queryFn: () => unwrap(api.GET("/clients/{clientId}/site-billing", { params: { path: { clientId } } })),
  });
}

/** Every step, newest first; loads only while the history is open. */
export function useSiteBillingChanges(clientId: string, page: number, enabled: boolean) {
  return useQuery({
    queryKey: [...SITE_BILLING(clientId), "changes", page],
    queryFn: () => unwrap(api.GET("/clients/{clientId}/site-billing/changes", { params: { path: { clientId }, query: { page } } })),
    placeholderData: keepPreviousData,
    enabled,
  });
}

/** A saved mode or site detail also changes what the Staffing tab offers and a site rate the staffing quote (T-2111), so those keys refresh too. */
export function useSetSiteBilling(clientId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: SetSiteBillingBody) => unwrap(api.PUT("/clients/{clientId}/site-billing", { params: { path: { clientId } }, body })),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: SITE_BILLING(clientId) });
      void queryClient.invalidateQueries({ queryKey: ["invoices"] });
      void queryClient.invalidateQueries({ queryKey: staffingQuoteKey(clientId) });
    },
  });
}
