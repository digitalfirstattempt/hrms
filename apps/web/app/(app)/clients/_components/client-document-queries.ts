import type { ClientDocumentKind } from "@fa/shared";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api/client";
import { unwrap } from "@/lib/api/errors";
import type { components } from "@/lib/api/schema";

export type ClientDocument = components["schemas"]["ClientDocumentResponse"];

/** Under the clients slug, so one invalidation refreshes everything about a client (queries.ts). */
const KEY = ["clients", "documents"] as const;

/** One page of a client's documents, newest first (`GET /clients/:clientId/documents`, T-2346). */
export function useClientDocuments(clientId: string, page: number, kind: ClientDocumentKind | undefined, archived: boolean) {
  return useQuery({
    queryKey: [...KEY, clientId, page, kind ?? null, archived],
    queryFn: () =>
      unwrap(
        api.GET("/clients/{clientId}/documents", {
          params: { path: { clientId }, query: { page, kind, archived: archived || undefined } },
        }),
      ),
    placeholderData: keepPreviousData,
  });
}

export function useUploadClientDocument(clientId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ file, kind, label }: { file: File; kind: ClientDocumentKind; label: string }) =>
      unwrap(
        api.POST("/clients/{clientId}/documents", {
          params: { path: { clientId } },
          // The generated type says `string` (binary); the real body is the file, sent as multipart.
          body: { file: "", kind, label },
          bodySerializer: () => {
            const form = new FormData();
            form.append("kind", kind);
            form.append("label", label);
            form.append("file", file);
            return form;
          },
        }),
      ),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: KEY }),
  });
}

export function useArchiveClientDocument(clientId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => unwrap(api.POST("/clients/{clientId}/documents/{id}/archive", { params: { path: { clientId, id } } })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: KEY }),
  });
}

/** One document's file as a blob, for a download link. The API logs the download as a sensitive read. */
export function useDownloadClientDocument(clientId: string) {
  return useMutation({
    mutationFn: (id: string) => unwrap(api.GET("/clients/{clientId}/documents/{id}/file", { params: { path: { clientId, id } }, parseAs: "blob" })),
  });
}
