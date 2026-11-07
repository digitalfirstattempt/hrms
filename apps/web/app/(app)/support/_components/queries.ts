import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api/client";
import { unwrap } from "@/lib/api/errors";
import type { components, operations } from "@/lib/api/schema";

export type SupportRequest = components["schemas"]["SupportRequestResponse"];
export type RaiseSupportBody = components["schemas"]["RaiseSupportRequestDto"];
export type SupportListParams = NonNullable<operations["SupportRequestsController_list"]["parameters"]["query"]>;
export type PlatformSupportListParams = NonNullable<operations["PlatformSupportController_list"]["parameters"]["query"]>;

/** Every key of this module starts with the slug, so one invalidation refreshes both desks. */
const SUPPORT = "support";

/** Which desks the caller may open (`GET /support-requests/access`, T-828). */
export function useSupportAccess() {
  return useQuery({
    queryKey: [SUPPORT, "access"],
    queryFn: () => unwrap(api.GET("/support-requests/access")),
  });
}

/** One page of the agency's own requests. */
export function useSupportRequests(params: SupportListParams) {
  return useQuery({
    queryKey: [SUPPORT, "agency", params],
    queryFn: () => unwrap(api.GET("/support-requests", { params: { query: params } })),
    placeholderData: keepPreviousData,
  });
}

/** One page of every agency's requests (platform operators only). */
export function usePlatformSupportRequests(params: PlatformSupportListParams, enabled: boolean) {
  return useQuery({
    queryKey: [SUPPORT, "platform", params],
    queryFn: () => unwrap(api.GET("/platform/support-requests", { params: { query: params } })),
    placeholderData: keepPreviousData,
    enabled,
  });
}

/** The platform people a request can be assigned to. */
export function useSupportOperators(enabled: boolean) {
  return useQuery({
    queryKey: [SUPPORT, "operators"],
    queryFn: () => unwrap(api.GET("/platform/support-requests/operators")),
    enabled,
  });
}

/** Adds a file to a request (`POST .../evidence`, multipart), from the agency or the platform desk (T-1542). */
export function useUploadSupportEvidence(platform: boolean) {
  const refresh = useRefresh();
  return useMutation({
    mutationFn: ({ id, file }: { id: string; file: File }) => {
      // The generated type says `string` (binary); the real body is the file, sent as multipart.
      const options = {
        params: { path: { id } },
        body: { file: "" },
        bodySerializer: () => {
          const form = new FormData();
          form.append("file", file);
          return form;
        },
      };
      return unwrap(platform ? api.POST("/platform/support-requests/{id}/evidence", options) : api.POST("/support-requests/{id}/evidence", options));
    },
    onSettled: refresh,
  });
}

/** A file as a blob (`GET .../evidence/:evidenceId`), for a download link. */
export function useDownloadSupportEvidence(platform: boolean) {
  return useMutation({
    mutationFn: ({ id, evidenceId }: { id: string; evidenceId: string }) => {
      const options = { params: { path: { id, evidenceId } }, parseAs: "blob" as const };
      return unwrap(platform ? api.GET("/platform/support-requests/{id}/evidence/{evidenceId}", options) : api.GET("/support-requests/{id}/evidence/{evidenceId}", options));
    },
  });
}

function useRefresh() {
  const queryClient = useQueryClient();
  return () => queryClient.invalidateQueries({ queryKey: [SUPPORT] });
}

export function useRaiseSupportRequest() {
  const refresh = useRefresh();
  return useMutation({
    mutationFn: (body: RaiseSupportBody) => unwrap(api.POST("/support-requests", { body })),
    onSuccess: refresh,
  });
}

export function useWithdrawSupportRequest() {
  const refresh = useRefresh();
  return useMutation({
    mutationFn: ({ id, note }: { id: string; note: string }) =>
      unwrap(api.POST("/support-requests/{id}/withdraw", { params: { path: { id } }, body: { note: note || null } })),
    onSuccess: refresh,
  });
}

export function useStartSupportRequest() {
  const refresh = useRefresh();
  return useMutation({
    mutationFn: ({ id, note }: { id: string; note: string }) =>
      unwrap(api.POST("/platform/support-requests/{id}/start", { params: { path: { id } }, body: { note: note || null } })),
    onSuccess: refresh,
  });
}

export function useAssignSupportRequest() {
  const refresh = useRefresh();
  return useMutation({
    mutationFn: ({ id, assigneeId, note }: { id: string; assigneeId: string | null; note: string }) =>
      unwrap(api.POST("/platform/support-requests/{id}/assign", { params: { path: { id } }, body: { assigneeId, note: note || null } })),
    onSuccess: refresh,
  });
}

export function useResolveSupportRequest() {
  const refresh = useRefresh();
  return useMutation({
    mutationFn: ({ id, outcome, note }: { id: string; outcome: "RESOLVED" | "CLOSED"; note: string }) =>
      unwrap(api.POST("/platform/support-requests/{id}/resolve", { params: { path: { id } }, body: { outcome, note } })),
    onSuccess: refresh,
  });
}
