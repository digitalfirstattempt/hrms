import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api/client";
import { unwrap } from "@/lib/api/errors";
import type { components, operations } from "@/lib/api/schema";

export type Lead = components["schemas"]["LeadResponse"];
export type CreateLeadBody = components["schemas"]["CreateLeadDto"];
export type UpdateLeadBody = components["schemas"]["UpdateLeadDto"];
export type LeadListParams = NonNullable<operations["LeadsController_list"]["parameters"]["query"]>;

/** Every key of this module starts with the slug, so one invalidation refreshes the list and the open lead. */
const LEADS = "leads";

/** One page of leads (`GET /leads`). The previous page stays on screen while the next loads. */
export function useLeads(params: LeadListParams) {
  return useQuery({
    queryKey: [LEADS, "list", params],
    queryFn: () => unwrap(api.GET("/leads", { params: { query: params } })),
    placeholderData: keepPreviousData,
  });
}

/** One lead (`GET /leads/:id`); archived ones still load. */
export function useLead(id: string) {
  return useQuery({
    queryKey: [LEADS, "detail", id],
    queryFn: () => unwrap(api.GET("/leads/{id}", { params: { path: { id } } })),
  });
}

export function useCreateLead() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: CreateLeadBody) => unwrap(api.POST("/leads", { body })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [LEADS] }),
  });
}

export function useUpdateLead() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, body }: { id: string; body: UpdateLeadBody }) => unwrap(api.PATCH("/leads/{id}", { params: { path: { id } }, body })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [LEADS] }),
  });
}

/** Archives a lead (`POST /leads/:id/archive`). There is no unarchive. */
export function useArchiveLead() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => unwrap(api.POST("/leads/{id}/archive", { params: { path: { id } } })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [LEADS] }),
  });
}

/** Turns a lead into a candidate (`POST /leads/:id/convert`); refreshes leads and candidates. */
export function useConvertLead() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => unwrap(api.POST("/leads/{id}/convert", { params: { path: { id } } })),
    onSuccess: () =>
      Promise.all([queryClient.invalidateQueries({ queryKey: [LEADS] }), queryClient.invalidateQueries({ queryKey: ["candidates"] })]),
  });
}
