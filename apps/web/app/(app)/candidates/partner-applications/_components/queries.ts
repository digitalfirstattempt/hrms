import { DEFAULT_PAGE_SIZE } from "@fa/shared";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api/client";
import { unwrap } from "@/lib/api/errors";
import type { components, operations } from "@/lib/api/schema";
import { invalidateStageDependents } from "@/lib/query-keys";

export type PartnerApplication = components["schemas"]["SubmissionResponse"];
export type PartnerCallStatusBody = components["schemas"]["SetPartnerCallStatusDto"];
export type PartnerCallChange = components["schemas"]["SubmissionCallChangeResponse"];

/** The list filters this tab sends; the source is always the vendor one. */
export type PartnerApplicationParams = Omit<NonNullable<operations["SubmissionsController_list"]["parameters"]["query"]>, "origin" | "candidateId">;

/**
 * One page of vendor-sent submissions in the caller's scope (`GET /submissions?origin=VENDOR`, T-2359, D-22359). The key
 * starts with the module slug, so a stage move anywhere in Candidates refreshes it.
 */
export function usePartnerApplications(params: PartnerApplicationParams) {
  return useQuery({
    queryKey: ["candidates", "partner-applications", params],
    queryFn: () => unwrap(api.GET("/submissions", { params: { query: { ...params, origin: "VENDOR" } } })),
    placeholderData: keepPreviousData,
  });
}

/** Logs a call on a partner application (`PUT /submissions/:id/call-status`, T-2474); the first call also picks it. */
export function useSetPartnerCallStatus() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, body }: { id: string; body: PartnerCallStatusBody }) =>
      unwrap(api.PUT("/submissions/{id}/call-status", { params: { path: { id } }, body })),
    onSuccess: () => invalidateStageDependents(queryClient),
  });
}

/** The calls logged on one partner application, newest first, one page (`GET /submissions/:id/call-log`, T-2474). */
export function usePartnerCallLog(id: string, page = 1) {
  return useQuery({
    queryKey: ["candidates", "partner-applications", "call-log", id, page],
    queryFn: () => unwrap(api.GET("/submissions/{id}/call-log", { params: { path: { id }, query: { page, pageSize: DEFAULT_PAGE_SIZE } } })),
    placeholderData: keepPreviousData,
  });
}

export type PartnerCandidate = components["schemas"]["PartnerCandidateResponse"];
export type PartnerCandidateParams = NonNullable<operations["PartnerCandidatesController_list"]["parameters"]["query"]>;

/** One page of vendor candidates on no job yet, in the caller's scope (`GET /partner-candidates`, T-2543, D-22543). */
export function usePartnerCandidates(params: PartnerCandidateParams) {
  return useQuery({
    queryKey: ["candidates", "partner-applications", "no-job", params],
    queryFn: () => unwrap(api.GET("/partner-candidates", { params: { query: params } })),
    placeholderData: keepPreviousData,
  });
}

/** Logs a call on a vendor candidate with no job (`PUT /partner-candidates/:id/call-status`, T-2543). */
export function useSetPartnerCandidateCallStatus() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, body }: { id: string; body: PartnerCallStatusBody }) =>
      unwrap(api.PUT("/partner-candidates/{id}/call-status", { params: { path: { id } }, body })),
    onSuccess: () => invalidateStageDependents(queryClient),
  });
}

/** The calls logged on one vendor candidate with no job, newest first, one page (T-2543). */
export function usePartnerCandidateCallLog(id: string, page = 1) {
  return useQuery({
    queryKey: ["candidates", "partner-applications", "no-job", "call-log", id, page],
    queryFn: () => unwrap(api.GET("/partner-candidates/{id}/call-log", { params: { path: { id }, query: { page, pageSize: DEFAULT_PAGE_SIZE } } })),
    placeholderData: keepPreviousData,
  });
}
