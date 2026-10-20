import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api/client";
import { unwrap } from "@/lib/api/errors";
import type { components } from "@/lib/api/schema";

export type EarningComponent = components["schemas"]["EarningComponentResponse"];
export type EarningInput = components["schemas"]["CreateEarningComponentDto"];
export type EarningChange = components["schemas"]["EarningComponentChangeResponse"];
export type EarningPatch = components["schemas"]["UpdateEarningComponentDto"];

/** Every key starts with the slug, so one invalidation refreshes the list. */
const EARNINGS = "earning-components";

/** One page of the earning components (`GET /earning-components`, Owner only). */
export function useEarningComponents(page: number, pageSize: number) {
  return useQuery({
    queryKey: [EARNINGS, "list", page, pageSize],
    queryFn: () => unwrap(api.GET("/earning-components", { params: { query: { page, pageSize } } })),
    placeholderData: keepPreviousData,
  });
}

/** One page of the change log (`GET /earning-components/changes`, Owner only), newest first. */
export function useEarningChanges(page: number, pageSize: number) {
  return useQuery({
    queryKey: [EARNINGS, "changes", page, pageSize],
    queryFn: () => unwrap(api.GET("/earning-components/changes", { params: { query: { page, pageSize } } })),
    placeholderData: keepPreviousData,
  });
}

export function useCreateEarning() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: EarningInput) => unwrap(api.POST("/earning-components", { body })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [EARNINGS] }),
  });
}

export function useUpdateEarning() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, body }: { id: string; body: EarningPatch }) =>
      unwrap(api.PATCH("/earning-components/{id}", { params: { path: { id } }, body })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [EARNINGS] }),
  });
}

export function useArchiveEarning() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => unwrap(api.POST("/earning-components/{id}/archive", { params: { path: { id } } })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [EARNINGS] }),
  });
}
