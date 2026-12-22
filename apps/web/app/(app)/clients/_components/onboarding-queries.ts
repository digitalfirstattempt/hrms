import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { api } from "@/lib/api/client";
import { unwrap } from "@/lib/api/errors";
import { invalidateClients } from "@/lib/query-keys";
import type { components, operations } from "@/lib/api/schema";

export type OnboardingInvite = components["schemas"]["OnboardingInviteResponse"];
export type CreatedOnboardingInvite = components["schemas"]["CreatedOnboardingInviteResponse"];
export type CreateOnboardingInviteBody = components["schemas"]["CreateOnboardingInviteDto"];
export type OnboardingSubmissionSummary = components["schemas"]["OnboardingSubmissionSummary"];
export type OnboardingSubmission = components["schemas"]["OnboardingSubmissionResponse"];
export type OnboardingInviteParams = NonNullable<operations["ClientOnboardingController_listInvites"]["parameters"]["query"]>;
export type OnboardingSubmissionParams = NonNullable<operations["ClientOnboardingController_listSubmissions"]["parameters"]["query"]>;

/** Every key of the onboarding screens starts with this, so a decision refreshes the lists and the open sheet. */
const ONBOARDING = "client-onboarding";

export function useOnboardingSubmissions(params: OnboardingSubmissionParams) {
  return useQuery({
    queryKey: [ONBOARDING, "submissions", params],
    queryFn: () => unwrap(api.GET("/client-onboarding/submissions", { params: { query: params } })),
    placeholderData: keepPreviousData,
  });
}

export function useOnboardingSubmission(id: string | null) {
  return useQuery({
    queryKey: [ONBOARDING, "submission", id],
    queryFn: () => unwrap(api.GET("/client-onboarding/submissions/{id}", { params: { path: { id: id ?? "" } } })),
    enabled: id !== null,
  });
}

export function useOnboardingInvites(params: OnboardingInviteParams, enabled: boolean) {
  return useQuery({
    queryKey: [ONBOARDING, "invites", params],
    queryFn: () => unwrap(api.GET("/client-onboarding/invites", { params: { query: params } })),
    placeholderData: keepPreviousData,
    enabled,
  });
}

/** A new link. The answer holds the token, shown once: it is never put in the query cache's lists. */
export function useCreateOnboardingInvite() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: CreateOnboardingInviteBody) => unwrap(api.POST("/client-onboarding/invites", { body })),
    gcTime: 0,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [ONBOARDING, "invites"] }),
  });
}

export function useRevokeOnboardingInvite() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => unwrap(api.POST("/client-onboarding/invites/{id}/revoke", { params: { path: { id } } })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [ONBOARDING] }),
  });
}

/**
 * Approves into a client. The new client shows in Clients, so that list is refreshed too. The toast is here, not in the caller's `mutate`
 * options: the refresh turns the submission Approved and unmounts the decision buttons, and callbacks given to `mutate` do not run once
 * the component that made the call is gone.
 */
export function useApproveOnboarding(id: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: components["schemas"]["ApproveOnboardingDto"]) =>
      unwrap(api.POST("/client-onboarding/submissions/{id}/approve", { params: { path: { id } }, body })),
    onSuccess: () => {
      toast.success("Approved. The client was added.");
      return Promise.all([queryClient.invalidateQueries({ queryKey: [ONBOARDING] }), invalidateClients(queryClient)]);
    },
  });
}

/** Rejects with a reason. The toast is here for the same reason as in `useApproveOnboarding`. */
export function useRejectOnboarding(id: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (reason: string) => unwrap(api.POST("/client-onboarding/submissions/{id}/reject", { params: { path: { id } }, body: { reason } })),
    onSuccess: () => {
      toast.success("Submission rejected.");
      return queryClient.invalidateQueries({ queryKey: [ONBOARDING] });
    },
  });
}

/** One uploaded file as a blob, for a download link. */
export function useDownloadOnboardingDocument() {
  return useMutation({
    mutationFn: ({ submissionId, documentId }: { submissionId: string; documentId: string }) =>
      unwrap(api.GET("/client-onboarding/submissions/{id}/documents/{documentId}", { params: { path: { id: submissionId, documentId } }, parseAs: "blob" })),
  });
}
