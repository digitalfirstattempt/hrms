import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { ClientOnboardingDocumentKind } from "@fa/shared";
import { api } from "@/lib/api/client";
import { ApiError, unwrap } from "@/lib/api/errors";
import type { components } from "@/lib/api/schema";

export type OnboardingLink = components["schemas"]["PublicOnboardingLinkResponse"];
export type SubmitOnboardingBody = components["schemas"]["SubmitOnboardingDto"];

/** Keyed by the token so each link has its own cache; never retried on a 404 (the link is simply not valid). */
const key = (token: string) => ["onboard", token] as const;

/** The greeting and state of the client's own link (`GET /client-onboarding/public/:token`). No session. */
export function useOnboardingLink(token: string) {
  return useQuery({
    queryKey: key(token),
    queryFn: () => unwrap(api.GET("/client-onboarding/public/{token}", { params: { path: { token } } })),
    retry: (count, error) => !(error instanceof ApiError && error.status < 500) && count < 2,
    refetchOnWindowFocus: false,
  });
}

export function useSubmitOnboarding(token: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: SubmitOnboardingBody) => unwrap(api.POST("/client-onboarding/public/{token}", { params: { path: { token } }, body })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: key(token) }),
  });
}

/** One document (`POST .../documents?kind=`, multipart). The generated type says `string` for the binary field. */
export function useUploadOnboardingDocument(token: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ kind, file }: { kind: ClientOnboardingDocumentKind; file: File }) =>
      unwrap(
        api.POST("/client-onboarding/public/{token}/documents", {
          params: { path: { token }, query: { kind } },
          body: { file: "" },
          bodySerializer: () => {
            const form = new FormData();
            form.append("file", file);
            return form;
          },
        }),
      ),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: key(token) }),
  });
}
