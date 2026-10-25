import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api/client";
import { unwrap } from "@/lib/api/errors";
import type { components } from "@/lib/api/schema";

export type EmployerContributionInput = components["schemas"]["CreateEmployerContributionComponentDto"];
export type EmployerContributionPatch = components["schemas"]["UpdateEmployerContributionComponentDto"];

/** Every key starts with the slug, so one invalidation refreshes the list. */
const CONTRIBUTIONS = "employer-contribution-components";

/** One page of the employer contribution components (`GET /employer-contribution-components`, Owner only). */
export function useEmployerContributionComponents(page: number, pageSize: number) {
  return useQuery({
    queryKey: [CONTRIBUTIONS, "list", page, pageSize],
    queryFn: () => unwrap(api.GET("/employer-contribution-components", { params: { query: { page, pageSize } } })),
    placeholderData: keepPreviousData,
  });
}

/** One page of the change log (`GET /employer-contribution-components/changes`, Owner only), newest first. */
export function useEmployerContributionChanges(page: number, pageSize: number) {
  return useQuery({
    queryKey: [CONTRIBUTIONS, "changes", page, pageSize],
    queryFn: () => unwrap(api.GET("/employer-contribution-components/changes", { params: { query: { page, pageSize } } })),
    placeholderData: keepPreviousData,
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

export function useArchiveEmployerContribution() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => unwrap(api.POST("/employer-contribution-components/{id}/archive", { params: { path: { id } } })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [CONTRIBUTIONS] }),
  });
}
