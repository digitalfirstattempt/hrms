import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api/client";
import { unwrap } from "@/lib/api/errors";
import type { components } from "@/lib/api/schema";

export type ClientGstCertificate = components["schemas"]["ClientGstCertificateResponse"];

/** Under the clients slug, so one invalidation refreshes everything about a client (queries.ts). */
const KEY = ["clients", "gst-certificates"] as const;

/** One page of a client's GST certificate files, newest first (`GET /clients/:clientId/gst-certificates`, T-1701). */
export function useGstCertificates(clientId: string, page: number) {
  return useQuery({
    queryKey: [...KEY, clientId, page],
    queryFn: () => unwrap(api.GET("/clients/{clientId}/gst-certificates", { params: { path: { clientId }, query: { page } } })),
    placeholderData: keepPreviousData,
  });
}

export function useUploadGstCertificate(clientId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (file: File) =>
      unwrap(
        api.POST("/clients/{clientId}/gst-certificates", {
          params: { path: { clientId } },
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
export function useDownloadGstCertificate(clientId: string) {
  return useMutation({
    mutationFn: (version: number) =>
      unwrap(api.GET("/clients/{clientId}/gst-certificates/{version}/file", { params: { path: { clientId, version } }, parseAs: "blob" })),
  });
}
