import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { TaxRegime } from "@fa/shared";
import { api } from "@/lib/api/client";
import { unwrap } from "@/lib/api/errors";
import type { components } from "@/lib/api/schema";

export type TaxRegimeRules = components["schemas"]["TaxRegimeResponse"];
export type TaxRulesInput = components["schemas"]["UpdateTaxRegimeDto"];
export type TaxPerson = components["schemas"]["TaxPersonResponse"];
export type TaxChange = components["schemas"]["TaxChangeResponse"];

/** Every key starts with the slug, so one invalidation refreshes the rules, the people and the log. */
const TAX = "tax";

/** Both regimes' rules (`GET /tax/config`, Owner only). */
export function useTaxConfig() {
  return useQuery({
    queryKey: [TAX, "config"],
    queryFn: () => unwrap(api.GET("/tax/config")),
  });
}

/** One page of active people with their regime (`GET /tax/people`, Owner only). */
export function useTaxPeople(page: number, pageSize: number, q: string) {
  return useQuery({
    queryKey: [TAX, "people", page, pageSize, q],
    queryFn: () => unwrap(api.GET("/tax/people", { params: { query: { page, pageSize, q: q || undefined } } })),
    placeholderData: keepPreviousData,
  });
}

/** One page of the change log (`GET /tax/changes`, Owner only), newest first. */
export function useTaxChanges(page: number, pageSize: number) {
  return useQuery({
    queryKey: [TAX, "changes", page, pageSize],
    queryFn: () => unwrap(api.GET("/tax/changes", { params: { query: { page, pageSize } } })),
    placeholderData: keepPreviousData,
  });
}

export function useSaveTaxRules() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ regime, body }: { regime: TaxRegime; body: TaxRulesInput }) => unwrap(api.PUT("/tax/config/{regime}", { params: { path: { regime } }, body })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [TAX] }),
  });
}

export function useSetPersonRegime() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ userId, regime }: { userId: string; regime: TaxRegime }) => unwrap(api.PATCH("/tax/people/{userId}", { params: { path: { userId } }, body: { regime } })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [TAX] }),
  });
}
