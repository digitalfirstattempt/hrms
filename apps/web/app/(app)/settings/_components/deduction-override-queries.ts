import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api/client";
import { unwrap } from "@/lib/api/errors";
import type { components } from "@/lib/api/schema";

export type DeductionOverride = components["schemas"]["DeductionOverrideResponse"];
export type DeductionOverrideInput = components["schemas"]["CreateDeductionOverrideDto"];
export type DeductionOverridePatch = components["schemas"]["UpdateDeductionOverrideDto"];
export type DeductionOverrideChange = components["schemas"]["DeductionOverrideChangeResponse"];

/** Every key starts with the slug, so one invalidation refreshes the list and the log. */
const OVERRIDES = "deduction-overrides";

/** One page of the per-person deduction exceptions (`GET /deduction-overrides`, Owner only). */
export function useDeductionOverrides(page: number, pageSize: number) {
  return useQuery({
    queryKey: [OVERRIDES, "list", page, pageSize],
    queryFn: () => unwrap(api.GET("/deduction-overrides", { params: { query: { page, pageSize } } })),
    placeholderData: keepPreviousData,
  });
}

/** One page of the exceptions' change log (`GET /deduction-overrides/changes`, Owner only), newest first. */
export function useDeductionOverrideChanges(page: number, pageSize: number) {
  return useQuery({
    queryKey: [OVERRIDES, "changes", page, pageSize],
    queryFn: () => unwrap(api.GET("/deduction-overrides/changes", { params: { query: { page, pageSize } } })),
    placeholderData: keepPreviousData,
  });
}

export function useCreateDeductionOverride() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: DeductionOverrideInput) => unwrap(api.POST("/deduction-overrides", { body })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [OVERRIDES] }),
  });
}

export function useUpdateDeductionOverride() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, body }: { id: string; body: DeductionOverridePatch }) =>
      unwrap(api.PATCH("/deduction-overrides/{id}", { params: { path: { id } }, body })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [OVERRIDES] }),
  });
}

export function useArchiveDeductionOverride() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => unwrap(api.POST("/deduction-overrides/{id}/archive", { params: { path: { id } } })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [OVERRIDES] }),
  });
}
