import { MAX_PAGE_SIZE } from "@fa/shared";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api/client";
import { unwrap } from "@/lib/api/errors";
import type { components, operations } from "@/lib/api/schema";

export type Candidate = components["schemas"]["CandidateResponse"];
export type CreateCandidateBody = components["schemas"]["CreateCandidateDto"];
export type UpdateCandidateBody = components["schemas"]["UpdateCandidateDto"];
type GeneratedListParams = NonNullable<operations["CandidatesController_list"]["parameters"]["query"]>;
/** The list filters. `location` is plain text; the generated type calls it an object (see `useCandidates`). */
export type CandidateListParams = Omit<GeneratedListParams, "location"> & { location?: string };
export type DuplicateCheck = components["schemas"]["CandidateDuplicatesResponse"];
export type DuplicateParams = NonNullable<operations["CandidatesController_checkDuplicates"]["parameters"]["query"]>;

/**
 * Every key of this module starts with the slug (the pipeline board's keys too, T-304), so one
 * invalidation refreshes the list, the open candidate and the board.
 */
const CANDIDATES = "candidates";

/** One page of candidates (`GET /candidates`). The previous page stays on screen while the next loads. */
export function useCandidates(params: CandidateListParams) {
  return useQuery({
    queryKey: [CANDIDATES, "list", params],
    // The DTO types `location` as `string | null`, which the OpenAPI generator renders as an empty
    // object type (TODO T-041, API fix). The value on the wire is the plain string.
    queryFn: () =>
      unwrap(api.GET("/candidates", { params: { query: { ...params, location: params.location as unknown as GeneratedListParams["location"] } } })),
    placeholderData: keepPreviousData,
  });
}

/** One candidate (`GET /candidates/:id`). */
export function useCandidate(id: string) {
  return useQuery({
    queryKey: [CANDIDATES, "detail", id],
    queryFn: () => unwrap(api.GET("/candidates/{id}", { params: { path: { id } } })),
  });
}

/**
 * Staff for the owner filter (`GET /employees`). One page of `MAX_PAGE_SIZE` covers the agency.
 * Recruiters only see their own candidates, so they never call it.
 */
export function useOwnerOptions(enabled: boolean) {
  return useQuery({
    queryKey: [CANDIDATES, "owners"],
    queryFn: () => unwrap(api.GET("/employees", { params: { query: { pageSize: MAX_PAGE_SIZE } } })),
    enabled,
  });
}

export function useCreateCandidate() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: CreateCandidateBody) => unwrap(api.POST("/candidates", { body })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [CANDIDATES] }),
  });
}

export function useUpdateCandidate() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, body }: { id: string; body: UpdateCandidateBody }) => unwrap(api.PATCH("/candidates/{id}", { params: { path: { id } }, body })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [CANDIDATES] }),
  });
}

/** Archives a candidate (`POST /candidates/:id/archive`). */
export function useArchiveCandidate() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => unwrap(api.POST("/candidates/{id}/archive", { params: { path: { id } } })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [CANDIDATES] }),
  });
}

/**
 * Whether a phone number or email already belongs to a candidate (`GET /candidates/duplicates`).
 * Called on blur of those fields, not as a query, so the form decides when to ask.
 */
export function useCheckDuplicates() {
  return useMutation({
    mutationFn: (query: DuplicateParams) => unwrap(api.GET("/candidates/duplicates", { params: { query } })),
  });
}

/** Replaces the resume (`PUT /candidates/:id/resume`, multipart). */
export function useUploadResume() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, file }: { id: string; file: File }) =>
      unwrap(
        api.PUT("/candidates/{id}/resume", {
          params: { path: { id } },
          // The generated type says `string` (binary); the real body is the file, sent as multipart.
          body: { file: "" },
          bodySerializer: () => {
            const form = new FormData();
            form.append("file", file);
            return form;
          },
        }),
      ),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [CANDIDATES] }),
  });
}

/** The resume file as a blob (`GET /candidates/:id/resume`), for a download link. */
export function useDownloadResume() {
  return useMutation({
    mutationFn: (id: string) => unwrap(api.GET("/candidates/{id}/resume", { params: { path: { id } }, parseAs: "blob" })),
  });
}
