import { DEFAULT_PAGE_SIZE } from "@fa/shared";
import { keepPreviousData, useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { nextPickerPage, PICKER_PAGE_SIZE } from "@/components/patterns/option-picker";
import { api } from "@/lib/api/client";
import { unwrap } from "@/lib/api/errors";
import { invalidateClients } from "@/lib/query-keys";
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
  return () => Promise.all([queryClient.invalidateQueries({ queryKey: PROSPECTS }), invalidateClients(queryClient)]);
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

export type InquiryClientRoute = components["schemas"]["InquiryClientRouteResponse"];

/** Responsible-client rules on the caller's clients (T-1693, D-2250), one page at a time. */
export function useInquiryClientRoutes(page: number, enabled: boolean) {
  return useQuery({
    queryKey: [...PROSPECTS, "client-routes", page],
    queryFn: () => unwrap(api.GET("/client-inquiry-routes/clients", { params: { query: { page, pageSize: DEFAULT_PAGE_SIZE } } })),
    placeholderData: keepPreviousData,
    enabled,
  });
}

export function useSetInquiryClientRoute() {
  const refresh = useRefresh();
  return useMutation({
    mutationFn: ({ clientId, assigneeId }: { clientId: string; assigneeId: string }) =>
      unwrap(api.PUT("/client-inquiry-routes/clients/{clientId}", { params: { path: { clientId } }, body: { assigneeId } })),
    onSuccess: refresh,
  });
}

/** Clears one client's rule (`DELETE /client-inquiry-routes/clients/:clientId`, T-2116): its inquiries follow its manager again. */
export function useClearInquiryClientRoute() {
  const refresh = useRefresh();
  return useMutation({
    mutationFn: (clientId: string) => unwrap(api.DELETE("/client-inquiry-routes/clients/{clientId}", { params: { path: { clientId } } })),
    onSuccess: refresh,
  });
}

/** Search the caller's clients for a picker (`GET /clients`, the API's client scope), a small page at a time with the next page on scroll (T-2444b). */
export function useClientSearch(q: string) {
  return useInfiniteQuery({
    queryKey: [...PROSPECTS, "client-search", q],
    queryFn: ({ pageParam }) => unwrap(api.GET("/clients", { params: { query: { q: q || undefined, page: pageParam, pageSize: PICKER_PAGE_SIZE } } })),
    initialPageParam: 1,
    getNextPageParam: nextPickerPage,
    placeholderData: keepPreviousData,
  });
}

/** Search the active people the caller may name on a rule (`GET /employees`, the API's employee scope), a small page at a time with the next page on scroll (T-2444b). */
export function useEmployeeSearch(q: string) {
  return useInfiniteQuery({
    queryKey: [...PROSPECTS, "employee-search", q],
    queryFn: ({ pageParam }) => unwrap(api.GET("/employees", { params: { query: { q: q || undefined, page: pageParam, pageSize: PICKER_PAGE_SIZE } } })),
    initialPageParam: 1,
    getNextPageParam: nextPickerPage,
    placeholderData: keepPreviousData,
  });
}

/** The public website inquiry form's state (T-1692, D-2251): on or off, and whether its link was made. */
export function useInquiryPublicPage(enabled: boolean) {
  return useQuery({
    queryKey: [...PROSPECTS, "public-page"],
    queryFn: () => unwrap(api.GET("/client-inquiries/public-page")),
    enabled,
  });
}

/** Makes the form's link (Owner). The token is only in this answer, so it is never cached. */
export function useMakeInquiryPublicLink() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => unwrap(api.POST("/client-inquiries/public-page/link")),
    gcTime: 0,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [...PROSPECTS, "public-page"] }),
  });
}
