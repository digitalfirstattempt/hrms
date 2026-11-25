import { MAX_PAGE_SIZE } from "@fa/shared";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api/client";
import { unwrap } from "@/lib/api/errors";
import type { components, operations } from "@/lib/api/schema";

export type Client = components["schemas"]["ClientResponse"];
export type CreateClientBody = components["schemas"]["CreateClientDto"];
export type UpdateClientBody = components["schemas"]["UpdateClientDto"];
export type ClientListParams = NonNullable<operations["ClientsController_list"]["parameters"]["query"]>;
export type ClientContact = components["schemas"]["ClientContactResponse"];
export type CreateContactBody = components["schemas"]["CreateClientContactDto"];
export type UpdateContactBody = components["schemas"]["UpdateClientContactDto"];
export type ClientChange = components["schemas"]["ClientChangeResponse"];
export type ClientApprovalChange = components["schemas"]["ClientApprovalChangeResponse"];
export type DecideApprovalBody = components["schemas"]["DecideClientApprovalDto"];
export type ClientCommercialEdit = components["schemas"]["ClientCommercialEditResponse"];
export type ClientFeeEdit = components["schemas"]["ClientFeeEditResponse"];
export type ClientEscalation = components["schemas"]["ClientEscalationResponse"];

/**
 * Every key of this module starts with the slug, so one invalidation refreshes the list, the open
 * client and its contacts (a contact change also changes the list's primary contact).
 */
const CLIENTS = "clients";

/** One page of clients (`GET /clients`). The previous page stays on screen while the next loads. */
export function useClients(params: ClientListParams) {
  return useQuery({
    queryKey: [CLIENTS, "list", params],
    queryFn: () => unwrap(api.GET("/clients", { params: { query: params } })),
    placeholderData: keepPreviousData,
  });
}

/** One client (`GET /clients/:id`); archived clients still load. `enabled` false asks nothing (the add form before its first save). */
export function useClient(id: string, enabled = true) {
  return useQuery({
    queryKey: [CLIENTS, "detail", id],
    queryFn: () => unwrap(api.GET("/clients/{id}", { params: { path: { id } } })),
    enabled,
  });
}

/** One page of a client's manager and status log, newest first (`GET /clients/:id/changes`, D-062). */
export function useClientChanges(id: string, page: number) {
  return useQuery({
    // Starts with the slug, so saving the client (which can add a row) refreshes the log.
    queryKey: [CLIENTS, "changes", id, page],
    queryFn: () => unwrap(api.GET("/clients/{id}/changes", { params: { path: { id }, query: { page } } })),
    placeholderData: keepPreviousData,
  });
}

/**
 * Active Managers the Owner can hand a client to (`GET /employees?role=MANAGER`, active only).
 * One page of `MAX_PAGE_SIZE` covers the agency; only the Owner calls it.
 */
export function useManagerOptions(enabled: boolean) {
  return useQuery({
    queryKey: [CLIENTS, "managers"],
    queryFn: () => unwrap(api.GET("/employees", { params: { query: { role: "MANAGER", pageSize: MAX_PAGE_SIZE } } })),
    enabled,
  });
}

/** Who may own a client's onboarding under `managerId` (`GET /onboarding-owner/options`, T-1715): Owners, that Manager and their Team Leads. */
export function useOnboardingOwnerOptions(managerId: string) {
  return useQuery({
    queryKey: [CLIENTS, "onboarding-owners", managerId],
    queryFn: () => unwrap(api.GET("/onboarding-owner/options", { params: { query: { managerId, pageSize: MAX_PAGE_SIZE } } })),
  });
}

export function useCreateClient() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: CreateClientBody) => unwrap(api.POST("/clients", { body })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [CLIENTS] }),
  });
}

export function useUpdateClient() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, body }: { id: string; body: UpdateClientBody }) => unwrap(api.PATCH("/clients/{id}", { params: { path: { id } }, body })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [CLIENTS] }),
  });
}

/** Archives a client (`POST /clients/:id/archive`). There is no unarchive (D-016). */
export function useArchiveClient() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => unwrap(api.POST("/clients/{id}/archive", { params: { path: { id } } })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [CLIENTS] }),
  });
}

/** One page of a client's active contacts (`GET /clients/:clientId/contacts`). */
export function useClientContacts(clientId: string, page: number, order: "primary" | "escalation" = "primary") {
  return useQuery({
    queryKey: [CLIENTS, "contacts", clientId, page, order],
    // The matrix (T-834) shows the whole client at once: one page of the largest size, by function and level.
    queryFn: () =>
      unwrap(
        api.GET("/clients/{clientId}/contacts", {
          params: { path: { clientId }, query: order === "escalation" ? { page, pageSize: MAX_PAGE_SIZE, order } : { page } },
        }),
      ),
    placeholderData: keepPreviousData,
  });
}

export function useCreateContact(clientId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: CreateContactBody) => unwrap(api.POST("/clients/{clientId}/contacts", { params: { path: { clientId } }, body })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [CLIENTS] }),
  });
}

/** Edits a contact; `isPrimary: true` makes it the client's primary and clears the others (D-016). */
export function useUpdateContact(clientId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, body }: { id: string; body: UpdateContactBody }) =>
      unwrap(api.PATCH("/clients/{clientId}/contacts/{id}", { params: { path: { clientId, id } }, body })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [CLIENTS] }),
  });
}

export function useArchiveContact(clientId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => unwrap(api.POST("/clients/{clientId}/contacts/{id}/archive", { params: { path: { clientId, id } } })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [CLIENTS] }),
  });
}

/** One page of a client's escalations, open ones first (`GET /clients/:clientId/escalations`, D-115). */
export function useClientEscalations(clientId: string, page: number) {
  return useQuery({
    queryKey: [CLIENTS, "escalations", clientId, page],
    queryFn: () => unwrap(api.GET("/clients/{clientId}/escalations", { params: { path: { clientId }, query: { page } } })),
    placeholderData: keepPreviousData,
  });
}

/** One page of a client's sourcing fee and fee basis edits, newest first (`GET /clients/:id/fee-edits`, T-1721). */
export function useClientFeeEdits(id: string, page: number) {
  return useQuery({
    queryKey: [CLIENTS, "fee-edits", id, page],
    queryFn: () => unwrap(api.GET("/clients/{id}/fee-edits", { params: { path: { id }, query: { page } } })),
    placeholderData: keepPreviousData,
  });
}

/** One page of a client's commercial change log, newest first (`GET /clients/:id/commercial-edits`, T-1914). */
export function useClientCommercialEdits(id: string, page: number) {
  return useQuery({
    queryKey: [CLIENTS, "commercial-edits", id, page],
    queryFn: () => unwrap(api.GET("/clients/{id}/commercial-edits", { params: { path: { id }, query: { page } } })),
    placeholderData: keepPreviousData,
  });
}

/** One page of the open escalations of every client in scope (`GET /client-escalations?status=OPEN`). */
export function useOpenEscalations(page: number, pageSize: number) {
  return useQuery({
    queryKey: [CLIENTS, "open-escalations", page, pageSize],
    queryFn: () => unwrap(api.GET("/client-escalations", { params: { query: { status: "OPEN", page, pageSize } } })),
    placeholderData: keepPreviousData,
  });
}

export function useRaiseEscalation(clientId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (note: string) => unwrap(api.POST("/clients/{clientId}/escalations", { params: { path: { clientId } }, body: { note } })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [CLIENTS] }),
  });
}

/** Resolves an open escalation with a note (`POST /clients/:clientId/escalations/:id/resolve`). */
export function useResolveEscalation(clientId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, note }: { id: string; note: string }) =>
      unwrap(api.POST("/clients/{clientId}/escalations/{id}/resolve", { params: { path: { clientId, id } }, body: { note } })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [CLIENTS] }),
  });
}

/** One page of a client's approval decisions, newest first (`GET /clients/:id/approval-changes`, D-224). */
export function useClientApprovalChanges(id: string, page: number) {
  return useQuery({
    queryKey: [CLIENTS, "approval-changes", id, page],
    queryFn: () => unwrap(api.GET("/clients/{id}/approval-changes", { params: { path: { id }, query: { page } } })),
    placeholderData: keepPreviousData,
  });
}

/** Approves or rejects a client's onboarding (`POST /clients/:id/approval`, D-223). */
export function useDecideApproval(id: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: DecideApprovalBody) => unwrap(api.POST("/clients/{id}/approval", { params: { path: { id } }, body })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [CLIENTS] }),
  });
}

export type ClientCover = components["schemas"]["ClientCoverResponse"];

/** One page of a client's manager covers, newest first (`GET /clients/:id/covers`, Owner and Manager, T-1901). */
export function useClientCovers(clientId: string, page: number) {
  return useQuery({
    queryKey: [CLIENTS, "covers", clientId, page],
    queryFn: () => unwrap(api.GET("/clients/{id}/covers", { params: { path: { id: clientId }, query: { page } } })),
    placeholderData: keepPreviousData,
  });
}

/** Active Owners and Managers, who may cover a client's manager (`GET /employees`, one page per role covers the agency). */
export function useCoverManagers() {
  const managers = useQuery({
    queryKey: [CLIENTS, "managers"],
    queryFn: () => unwrap(api.GET("/employees", { params: { query: { role: "MANAGER", pageSize: MAX_PAGE_SIZE } } })),
  });
  const owners = useQuery({
    queryKey: [CLIENTS, "owners"],
    queryFn: () => unwrap(api.GET("/employees", { params: { query: { role: "BOSS", pageSize: MAX_PAGE_SIZE } } })),
  });
  const people = managers.data && owners.data ? [...owners.data.items, ...managers.data.items] : undefined;
  return { people, error: managers.error ?? owners.error };
}

/** Sets up a manager cover (`POST /clients/:id/covers`). A cover that starts today moves the client, so the module refreshes. */
export function useCreateClientCover(clientId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: components["schemas"]["CreateClientCoverDto"]) =>
      unwrap(api.POST("/clients/{id}/covers", { params: { path: { id: clientId } }, body })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [CLIENTS] }),
  });
}

/** Ends a manager cover now (`POST /clients/:id/covers/:coverId/cancel`). */
export function useCancelClientCover(clientId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (coverId: string) => unwrap(api.POST("/clients/{id}/covers/{coverId}/cancel", { params: { path: { id: clientId, coverId } } })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [CLIENTS] }),
  });
}
