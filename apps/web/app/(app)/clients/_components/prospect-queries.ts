import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api/client";
import { unwrap } from "@/lib/api/errors";
import type { components, operations } from "@/lib/api/schema";

export type ClientProspect = components["schemas"]["ClientProspectResponse"];
export type ClientInquiry = components["schemas"]["ClientInquiryResponse"];
export type CreateProspectBody = components["schemas"]["CreateClientProspectDto"];
export type CreateInquiryBody = components["schemas"]["CreateClientInquiryDto"];
export type MoveProspectBody = components["schemas"]["MoveClientProspectDto"];
export type ProspectListParams = NonNullable<operations["ClientProspectsController_list"]["parameters"]["query"]>;
export type InquiryListParams = NonNullable<operations["ClientInquiriesController_list"]["parameters"]["query"]>;

/** Starts with the Clients slug (a screen of Clients), so a Clients write elsewhere can refresh it. */
const PROSPECTS = ["clients", "prospects"] as const;

export function useProspects(params: ProspectListParams) {
  return useQuery({
    queryKey: [...PROSPECTS, "list", params],
    queryFn: () => unwrap(api.GET("/client-prospects", { params: { query: params } })),
    placeholderData: keepPreviousData,
  });
}

export function useInquiries(params: InquiryListParams, enabled: boolean) {
  return useQuery({
    queryKey: [...PROSPECTS, "inquiries", params],
    queryFn: () => unwrap(api.GET("/client-inquiries", { params: { query: params } })),
    placeholderData: keepPreviousData,
    enabled,
  });
}

export function useInquiryRoutes(enabled: boolean) {
  return useQuery({
    queryKey: [...PROSPECTS, "routes"],
    queryFn: () => unwrap(api.GET("/client-inquiry-routes")),
    enabled,
  });
}

/** Every write refreshes prospects, inquiries and the Clients list (a convert adds a client). */
function useRefresh() {
  const queryClient = useQueryClient();
  return () => Promise.all([queryClient.invalidateQueries({ queryKey: PROSPECTS }), queryClient.invalidateQueries({ queryKey: ["clients"] })]);
}

export function useCreateProspect() {
  const refresh = useRefresh();
  return useMutation({
    mutationFn: (body: CreateProspectBody) => unwrap(api.POST("/client-prospects", { body })),
    onSuccess: refresh,
  });
}

export function useUpdateProspect() {
  const refresh = useRefresh();
  return useMutation({
    mutationFn: ({ id, body }: { id: string; body: Partial<CreateProspectBody> }) => unwrap(api.PATCH("/client-prospects/{id}", { params: { path: { id } }, body })),
    onSuccess: refresh,
  });
}

export function useMoveProspect() {
  const refresh = useRefresh();
  return useMutation({
    mutationFn: ({ id, body }: { id: string; body: MoveProspectBody }) => unwrap(api.POST("/client-prospects/{id}/stage", { params: { path: { id } }, body })),
    onSuccess: refresh,
  });
}

export function useConvertProspect() {
  const refresh = useRefresh();
  return useMutation({
    mutationFn: (id: string) => unwrap(api.POST("/client-prospects/{id}/convert", { params: { path: { id } } })),
    onSuccess: refresh,
  });
}

export function useArchiveProspect() {
  const refresh = useRefresh();
  return useMutation({
    mutationFn: (id: string) => unwrap(api.POST("/client-prospects/{id}/archive", { params: { path: { id } } })),
    onSuccess: refresh,
  });
}

export function useCreateInquiry() {
  const refresh = useRefresh();
  return useMutation({
    mutationFn: (body: CreateInquiryBody) => unwrap(api.POST("/client-inquiries", { body })),
    onSuccess: refresh,
  });
}

export function useSetInquiryRoute() {
  const refresh = useRefresh();
  return useMutation({
    mutationFn: ({ source, assigneeId }: { source: ClientInquiry["source"]; assigneeId: string }) =>
      unwrap(api.PUT("/client-inquiry-routes/{source}", { params: { path: { source } }, body: { assigneeId } })),
    onSuccess: refresh,
  });
}
