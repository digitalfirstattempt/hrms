import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api/client";
import { unwrap } from "@/lib/api/errors";
import type { components } from "@/lib/api/schema";

export type ClientAgreement = components["schemas"]["ClientAgreementResponse"];
export type ClientAgreementVersion = components["schemas"]["ClientAgreementVersionResponse"];
export type CreateAgreementBody = components["schemas"]["CreateClientAgreementDto"];
export type UpdateAgreementBody = components["schemas"]["UpdateClientAgreementDto"];

/** Under the clients slug, so one invalidation refreshes everything about a client (queries.ts). */
const KEY = ["clients", "agreements"] as const;

/** One page of a client's active agreements (`GET /clients/:clientId/agreements`, T-832). */
export function useClientAgreements(clientId: string, page: number) {
  return useQuery({
    queryKey: [...KEY, clientId, page],
    queryFn: () => unwrap(api.GET("/clients/{clientId}/agreements", { params: { path: { clientId }, query: { page } } })),
    placeholderData: keepPreviousData,
  });
}

/** Every file of one agreement, newest first; loads only while its history is open. */
export function useAgreementVersions(clientId: string, id: string, page: number, enabled: boolean) {
  return useQuery({
    queryKey: [...KEY, clientId, "versions", id, page],
    queryFn: () => unwrap(api.GET("/clients/{clientId}/agreements/{id}/versions", { params: { path: { clientId, id }, query: { page } } })),
    placeholderData: keepPreviousData,
    enabled,
  });
}

export function useCreateAgreement(clientId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: CreateAgreementBody) => unwrap(api.POST("/clients/{clientId}/agreements", { params: { path: { clientId } }, body })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: KEY }),
  });
}

export function useUpdateAgreement(clientId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, body }: { id: string; body: UpdateAgreementBody }) =>
      unwrap(api.PATCH("/clients/{clientId}/agreements/{id}", { params: { path: { clientId, id } }, body })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: KEY }),
  });
}

export function useArchiveAgreement(clientId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => unwrap(api.POST("/clients/{clientId}/agreements/{id}/archive", { params: { path: { clientId, id } } })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: KEY }),
  });
}

/** Adds a file as the next version (`POST .../versions`, multipart). */
export function useUploadAgreementVersion(clientId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, file }: { id: string; file: File }) =>
      unwrap(
        api.POST("/clients/{clientId}/agreements/{id}/versions", {
          params: { path: { clientId, id } },
          // The generated type says `string` (binary); the real body is the file, sent as multipart.
          body: { file: "" },
          bodySerializer: () => {
            const form = new FormData();
            form.append("file", file);
            return form;
          },
        }),
      ),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: KEY }),
  });
}

/** One version's file as a blob, for a download link. */
export function useDownloadAgreementVersion(clientId: string) {
  return useMutation({
    mutationFn: ({ id, version }: { id: string; version: number }) =>
      unwrap(api.GET("/clients/{clientId}/agreements/{id}/versions/{version}/file", { params: { path: { clientId, id, version } }, parseAs: "blob" })),
  });
}
