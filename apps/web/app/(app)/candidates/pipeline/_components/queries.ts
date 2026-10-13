import { DEFAULT_PAGE_SIZE, type Stage } from "@fa/shared";
import { keepPreviousData, useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api/client";
import { unwrap } from "@/lib/api/errors";
import type { components } from "@/lib/api/schema";

export type Submission = components["schemas"]["SubmissionResponse"];
export type StageChange = components["schemas"]["StageChangeResponse"];
export type MoveSubmissionBody = components["schemas"]["MoveSubmissionDto"];
export type CreateSubmissionBody = components["schemas"]["CreateSubmissionDto"];

/** Every key of the board starts with the module slug, then "pipeline", so one invalidation refreshes every column and the open card. */
const PIPELINE = ["candidates", "pipeline"] as const;

/** Picker results shown at once while searching. */
const PICKER_SIZE = 8;

/**
 * One board column: the submissions at `stage` (`GET /submissions?stage=`), a page at a time,
 * optionally only one candidate's (`candidateId`, T-038).
 * "Show more" loads the next page from the server; the column never holds an unbounded list.
 */
export function useStageColumn(stage: Stage, q: string | undefined, candidateId: string | undefined) {
  return useInfiniteQuery({
    queryKey: [...PIPELINE, "column", stage, q ?? "", candidateId ?? ""],
    queryFn: ({ pageParam }) =>
      unwrap(api.GET("/submissions", { params: { query: { stage, q, candidateId, page: pageParam, pageSize: DEFAULT_PAGE_SIZE } } })),
    initialPageParam: 1,
    getNextPageParam: (last) => (last.page * last.pageSize < last.total ? last.page + 1 : undefined),
  });
}

/** One submission (`GET /submissions/:id`). */
export function useSubmission(id: string) {
  return useQuery({
    queryKey: [...PIPELINE, "detail", id],
    queryFn: () => unwrap(api.GET("/submissions/{id}", { params: { path: { id } } })),
  });
}

/** One page of a submission's stage log, newest first (`GET /submissions/:id/stage-changes`). */
export function useStageChanges(id: string, page: number) {
  return useQuery({
    queryKey: [...PIPELINE, "history", id, page],
    queryFn: () =>
      unwrap(api.GET("/submissions/{id}/stage-changes", { params: { path: { id }, query: { page, pageSize: DEFAULT_PAGE_SIZE } } })),
  });
}

/** Moves a submission to another stage (`POST /submissions/:id/move`); the API logs the move. */
export function useMoveSubmission() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, body }: { id: string; body: MoveSubmissionBody }) =>
      unwrap(api.POST("/submissions/{id}/move", { params: { path: { id } }, body })),
    onSettled: () => queryClient.invalidateQueries({ queryKey: PIPELINE }),
  });
}

/** Puts a candidate forward for a requirement at Interested (`POST /submissions`). */
export function useCreateSubmission() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: CreateSubmissionBody) => unwrap(api.POST("/submissions", { body })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: PIPELINE }),
  });
}

/** Candidates in the caller's scope matching `q`, for the add picker (`GET /candidates`). */
export function useCandidateOptions(q: string) {
  return useQuery({
    queryKey: [...PIPELINE, "candidate-options", q],
    queryFn: () => unwrap(api.GET("/candidates", { params: { query: { q: q || undefined, pageSize: PICKER_SIZE } } })),
    placeholderData: keepPreviousData,
  });
}

/** Open requirements the caller works on matching `q`, for the add picker (`GET /requirements`). */
export function useRequirementOptions(q: string) {
  return useQuery({
    queryKey: [...PIPELINE, "requirement-options", q],
    queryFn: () =>
      unwrap(api.GET("/requirements", { params: { query: { q: q || undefined, status: "OPEN", pageSize: PICKER_SIZE } } })),
    placeholderData: keepPreviousData,
  });
}
