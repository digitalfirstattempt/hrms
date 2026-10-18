import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api/client";
import { unwrap } from "@/lib/api/errors";
import type { components } from "@/lib/api/schema";

export type DeductionComponent = components["schemas"]["DeductionComponentResponse"];
export type DeductionInput = components["schemas"]["CreateDeductionComponentDto"];
export type DeductionChange = components["schemas"]["DeductionComponentChangeResponse"];
export type DeductionPatch = components["schemas"]["UpdateDeductionComponentDto"];

/** Every key starts with the slug, so one invalidation refreshes the list. */
const DEDUCTIONS = "deduction-components";

/** One page of the deduction components (`GET /deduction-components`, Owner only). */
export function useDeductionComponents(page: number, pageSize: number) {
  return useQuery({
    queryKey: [DEDUCTIONS, "list", page, pageSize],
    queryFn: () => unwrap(api.GET("/deduction-components", { params: { query: { page, pageSize } } })),
    placeholderData: keepPreviousData,
  });
}

/** One page of the change log (`GET /deduction-components/changes`, Owner only), newest first. */
export function useDeductionChanges(page: number, pageSize: number) {
  return useQuery({
    queryKey: [DEDUCTIONS, "changes", page, pageSize],
    queryFn: () => unwrap(api.GET("/deduction-components/changes", { params: { query: { page, pageSize } } })),
    placeholderData: keepPreviousData,
  });
}

export function useCreateDeduction() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: DeductionInput) => unwrap(api.POST("/deduction-components", { body })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [DEDUCTIONS] }),
  });
}

export function useUpdateDeduction() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, body }: { id: string; body: DeductionPatch }) =>
      unwrap(api.PATCH("/deduction-components/{id}", { params: { path: { id } }, body })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [DEDUCTIONS] }),
  });
}

export function useArchiveDeduction() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => unwrap(api.POST("/deduction-components/{id}/archive", { params: { path: { id } } })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [DEDUCTIONS] }),
  });
}
