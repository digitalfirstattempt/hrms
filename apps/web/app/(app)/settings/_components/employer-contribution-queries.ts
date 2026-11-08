import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api/client";
import { unwrap } from "@/lib/api/errors";
import type { components } from "@/lib/api/schema";

export type EmployerContribution = components["schemas"]["EmployerContributionComponentResponse"];
export type EmployerContributionInput = components["schemas"]["CreateEmployerContributionComponentDto"];
export type EmployerContributionPatch = components["schemas"]["UpdateEmployerContributionComponentDto"];
export type EmployerContributionRevision = components["schemas"]["ReviseEmployerContributionComponentDto"];
export type EmployerCostPreview = components["schemas"]["EmployerCostPreviewResponse"];

/** Every key starts with the slug, so one invalidation refreshes the list, the log and the preview. */
const CONTRIBUTIONS = "employer-contribution-components";

/** One page of the versions (`GET /employer-contribution-components`, Owner and Accounts). */
export function useEmployerContributionComponents(page: number, pageSize: number) {
  return useQuery({
    queryKey: [CONTRIBUTIONS, "list", page, pageSize],
    queryFn: () => unwrap(api.GET("/employer-contribution-components", { params: { query: { page, pageSize } } })),
    placeholderData: keepPreviousData,
  });
}

/** One page of the change log (`GET /employer-contribution-components/changes`), newest first. */
export function useEmployerContributionChanges(page: number, pageSize: number) {
  return useQuery({
    queryKey: [CONTRIBUTIONS, "changes", page, pageSize],
    queryFn: () => unwrap(api.GET("/employer-contribution-components/changes", { params: { query: { page, pageSize } } })),
    placeholderData: keepPreviousData,
  });
}

/** What the agency would pay on top for one person and month (`GET /employer-contribution-components/preview`); runs only with both. */
export function useEmployerCostPreview(userId: string | null, month: string) {
  return useQuery({
    queryKey: [CONTRIBUTIONS, "preview", userId, month],
    queryFn: () => unwrap(api.GET("/employer-contribution-components/preview", { params: { query: { userId: userId ?? "", month } } })),
    enabled: userId !== null,
  });
}

export function useCreateEmployerContribution() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: EmployerContributionInput) => unwrap(api.POST("/employer-contribution-components", { body })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [CONTRIBUTIONS] }),
  });
}

export function useUpdateEmployerContribution() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, body }: { id: string; body: EmployerContributionPatch }) =>
      unwrap(api.PATCH("/employer-contribution-components/{id}", { params: { path: { id } }, body })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [CONTRIBUTIONS] }),
  });
}

/** A new version from a date (`POST /employer-contribution-components/:id/versions`). */
export function useReviseEmployerContribution() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, body }: { id: string; body: EmployerContributionRevision }) =>
      unwrap(api.POST("/employer-contribution-components/{id}/versions", { params: { path: { id } }, body })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [CONTRIBUTIONS] }),
  });
}

export type EmployerCostExemption = components["schemas"]["EmployerCostExemptionResponse"];
export type EmployerCostExemptionInput = components["schemas"]["CreateEmployerCostExemptionDto"];

/** One page of the people exempt from an employer cost (`GET /employer-cost-exemptions`, T-1100). Same slug, so one invalidation refreshes the preview too. */
export function useEmployerCostExemptions(page: number, pageSize: number) {
  return useQuery({
    queryKey: [CONTRIBUTIONS, "exemptions", page, pageSize],
    queryFn: () => unwrap(api.GET("/employer-cost-exemptions", { params: { query: { page, pageSize } } })),
    placeholderData: keepPreviousData,
  });
}

export function useCreateEmployerCostExemption() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: EmployerCostExemptionInput) => unwrap(api.POST("/employer-cost-exemptions", { body })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [CONTRIBUTIONS] }),
  });
}

export function useArchiveEmployerCostExemption() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => unwrap(api.POST("/employer-cost-exemptions/{id}/archive", { params: { path: { id } } })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [CONTRIBUTIONS] }),
  });
}

export function useArchiveEmployerContribution() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => unwrap(api.POST("/employer-contribution-components/{id}/archive", { params: { path: { id } } })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [CONTRIBUTIONS] }),
  });
}
