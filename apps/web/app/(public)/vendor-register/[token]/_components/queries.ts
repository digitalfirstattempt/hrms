import type { VendorRegistrationDocumentField } from "@fa/shared";
import { useMutation, useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api/client";
import { ApiError, unwrap } from "@/lib/api/errors";
import type { components } from "@/lib/api/schema";
import { saveRegistrationDraftWith, type RegistrationDraftData } from "./registration-draft";

export type RegisterVendorBody = components["schemas"]["RegisterVendorDto"];
/** The vendor agreement in force, read and ticked on the form (T-1702, D-2201). */
export type RegistrationAgreement = components["schemas"]["VendorAgreementTermsResponse"];

/**
 * Where a registration form came from: a shared link (T-1905, D-1930) or the agency's always-on public page
 * (T-2049, D-2141). Both take the same body; only the route and what a 404 means differ.
 */
export type RegistrationKind = "link" | "agency";

/**
 * The agency name behind the token and the agreement in force. No session; a 404 means the link or page is not available
 * and is not retried.
 */
export function useRegistrationLink(kind: RegistrationKind, token: string) {
  return useQuery({
    queryKey: ["vendor-register", kind, token],
    queryFn: async (): Promise<{ agencyName: string; agreement: RegistrationAgreement }> =>
      kind === "link"
        ? unwrap(api.GET("/vendor-registration/public/{token}", { params: { path: { token } } }))
        : unwrap(api.GET("/vendor-registration/agency/{token}", { params: { path: { token } } })),
    retry: (count, error) => !(error instanceof ApiError && error.status < 500) && count < 2,
    refetchOnWindowFocus: false,
  });
}

/** A registration: the details and the KYC files by field name (T-2065, D-2142). */
export type RegistrationForm = { body: RegisterVendorBody; files: Partial<Record<VendorRegistrationDocumentField, File>> };

/** Sends the form as multipart: `data` is the JSON of the details, each file goes in its own field. */
function formData({ body, files }: RegistrationForm): FormData {
  const form = new FormData();
  form.append("data", JSON.stringify(body));
  for (const [field, file] of Object.entries(files)) if (file) form.append(field, file);
  return form;
}

export function useRegisterVendor(kind: RegistrationKind, token: string) {
  return useMutation({
    mutationFn: (input: RegistrationForm) => {
      const params = { path: { token } };
      // The generated type lists the form fields; the real body is the multipart form.
      const body = { data: "" };
      const bodySerializer = () => formData(input);
      return kind === "link"
        ? unwrap(api.POST("/vendor-registration/public/{token}", { params, body, bodySerializer }))
        : unwrap(api.POST("/vendor-registration/agency/{token}", { params, body, bodySerializer }));
    },
  });
}

/** A saved registration as the API answers it (T-2150, D-2430): the typed text and when the resume link stops. */
export type SavedRegistration = components["schemas"]["PublicVendorRegistrationDraftResponse"];

/**
 * What a save answers on this page: on the agency's public page the first save also says whether the link to finish
 * went to the email typed (T-2150a, D-22150a); `emailed` is absent on a shared link and on a later save.
 */
export type SavedRegistrationDraft = SavedRegistration & { emailed?: boolean };

/**
 * Saves the form so far on a shared link or the agency's public page: the first save makes the draft and answers its
 * resume token once (on the page it is also mailed); a later save names the draft by that token (in the body, never the
 * address). A draft that is no longer open is replaced by a new one (`renewed`). No session.
 */
export function useSaveRegistrationDraft(kind: RegistrationKind, token: string) {
  return useMutation({
    gcTime: 0,
    mutationFn: ({ data, resumeToken }: { data: RegistrationDraftData; resumeToken: string | null }) => {
      const params = { path: { token } };
      return saveRegistrationDraftWith<SavedRegistrationDraft>(
        resumeToken,
        kind === "link"
          ? {
              create: () => unwrap(api.POST("/vendor-registration/public/{token}/drafts", { params, body: { data } })),
              update: (resume) => unwrap(api.PUT("/vendor-registration/public/{token}/drafts", { params, body: { data, token: resume } })),
            }
          : {
              create: () => unwrap(api.POST("/vendor-registration/agency/{token}/drafts", { params, body: { data } })),
              update: (resume) => unwrap(api.PUT("/vendor-registration/agency/{token}/drafts", { params, body: { data, token: resume } })),
            },
      );
    },
  });
}

/** Opens a saved form from its resume link. A mutation, so the token is never in a query key or the cache. */
export function useResumeRegistrationDraft(kind: RegistrationKind, token: string) {
  return useMutation({
    gcTime: 0,
    mutationFn: (resumeToken: string) => {
      const params = { path: { token } };
      const body = { token: resumeToken };
      return kind === "link"
        ? unwrap(api.POST("/vendor-registration/public/{token}/drafts/resume", { params, body }))
        : unwrap(api.POST("/vendor-registration/agency/{token}/drafts/resume", { params, body }));
    },
  });
}

/** The PDF of the agreement in force as a blob, through the open link or page (T-2066, D-2202). */
export function useDownloadRegistrationAgreementPdf(kind: RegistrationKind, token: string) {
  return useMutation({
    mutationFn: () => {
      const params = { path: { token } };
      return kind === "link"
        ? unwrap(api.GET("/vendor-registration/public/{token}/agreement/pdf", { params, parseAs: "blob" }))
        : unwrap(api.GET("/vendor-registration/agency/{token}/agreement/pdf", { params, parseAs: "blob" }));
    },
  });
}
