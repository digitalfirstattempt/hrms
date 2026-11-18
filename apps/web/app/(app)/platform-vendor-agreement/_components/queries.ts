import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api/client";
import { unwrap } from "@/lib/api/errors";
import type { components } from "@/lib/api/schema";

const KEY = "vendor-agreement-terms";

export type VendorAgreementTerms = components["schemas"]["VendorAgreementTermsResponse"];

/** The vendor agreement version in force (`GET /vendor-agreement-terms/current`, T-1652, D-1701). */
export function useCurrentVendorAgreement() {
  return useQuery({
    queryKey: [KEY, "current"],
    queryFn: () => unwrap(api.GET("/vendor-agreement-terms/current")),
  });
}

/**
 * Publishes the next version (`POST /vendor-agreement-terms`, platform admin only, T-1702, D-2201). With a PDF the body
 * goes as multipart: the text in `body` and the file in `file` (T-2066, D-2202).
 */
export function usePublishVendorAgreement() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ body, pdf }: { body: string; pdf: File | null }) =>
      unwrap(
        api.POST("/vendor-agreement-terms", {
          body: { body },
          bodySerializer: (value) => {
            if (!pdf) return JSON.stringify(value);
            const form = new FormData();
            form.append("body", body);
            form.append("file", pdf);
            return form;
          },
        }),
      ),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [KEY] }),
  });
}

/** The PDF of the version in force as a blob (`GET /vendor-agreement-terms/current/pdf`, T-2066). */
export function useDownloadVendorAgreementPdf() {
  return useMutation({
    mutationFn: () => unwrap(api.GET("/vendor-agreement-terms/current/pdf", { parseAs: "blob" })),
  });
}

export type VendorAgreementTermsVersion = components["schemas"]["VendorAgreementTermsVersionResponse"];

/** One page of published versions, newest first (`GET /vendor-agreement-terms/versions`, platform admin only, T-2106). */
export function useVendorAgreementVersions(page: number) {
  return useQuery({
    queryKey: [KEY, "versions", page],
    queryFn: () => unwrap(api.GET("/vendor-agreement-terms/versions", { params: { query: { page, pageSize: VERSIONS_PAGE_SIZE } } })),
    placeholderData: keepPreviousData,
  });
}

export const VERSIONS_PAGE_SIZE = 10;
