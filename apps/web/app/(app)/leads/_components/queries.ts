import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api/client";
import { unwrap } from "@/lib/api/errors";
import type { components, operations } from "@/lib/api/schema";
import { assignEach } from "./assign-each";

export type Lead = components["schemas"]["LeadResponse"];
export type CreateLeadBody = components["schemas"]["CreateLeadDto"];
export type UpdateLeadBody = components["schemas"]["UpdateLeadDto"];
export type LeadImportResult = components["schemas"]["LeadImportResponse"];
export type LeadChannels = components["schemas"]["LeadChannelsResponse"];
export type LeadChannelRow = components["schemas"]["LeadChannelRow"];
export type LeadChannelParams = NonNullable<operations["LeadsController_channels"]["parameters"]["query"]>;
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

/** Per-channel counts over a window (`GET /leads/channels`); the previous window stays on screen while the next loads. */
export function useLeadChannels(params: LeadChannelParams) {
  return useQuery({
    queryKey: [LEADS, "channels", params],
    queryFn: () => unwrap(api.GET("/leads/channels", { params: { query: params } })),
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

/**
 * Assigns leads to one requirement (`POST /leads/:id/assign` for each, in turn, T-051, D-066): each
 * open lead is converted and put forward at Interested in its own transaction (D-054). A lead the API
 * refuses is named in `refused` and the others still go; see `assignEach`. Refreshes leads,
 * candidates and the pipeline board once, also after a stop part-way.
 */
export function useAssignLeads() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ leads, requirementId }: { leads: readonly Lead[]; requirementId: string }) =>
      assignEach(leads, (lead) => unwrap(api.POST("/leads/{id}/assign", { params: { path: { id: lead.id } }, body: { requirementId } }))),
    onSettled: () =>
      Promise.all([queryClient.invalidateQueries({ queryKey: [LEADS] }), queryClient.invalidateQueries({ queryKey: ["candidates"] })]),
  });
}

/** Imports leads from a CSV file (`POST /leads/import`, multipart field `file`). Rejected rows come back in the result, not as an error. */
export function useImportLeads() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (file: File) =>
      unwrap(
        api.POST("/leads/import", {
          // The generated type only knows the field exists; the real body is the form below. No Content-Type: the browser adds the boundary.
          body: { file: "" },
          bodySerializer: () => {
            const form = new FormData();
            form.append("file", file);
            return form;
          },
        }),
      ),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [LEADS] }),
  });
}
