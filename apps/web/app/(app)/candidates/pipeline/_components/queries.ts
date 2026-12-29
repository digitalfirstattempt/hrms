import { DEFAULT_PAGE_SIZE, offerLetterFileName, type Stage, type SubmissionOrigin, type SubmissionStatus } from "@fa/shared";
import { keepPreviousData, useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { nextPickerPage, PICKER_PAGE_SIZE } from "@/components/patterns/option-picker";
import { api } from "@/lib/api/client";
import { unwrap } from "@/lib/api/errors";
import type { components } from "@/lib/api/schema";
import { invalidateStageDependents } from "@/lib/query-keys";
import { saveBlob } from "@/lib/save-blob";

export type Submission = components["schemas"]["SubmissionResponse"];
export type StageChange = components["schemas"]["StageChangeResponse"];
export type MoveSubmissionBody = components["schemas"]["MoveSubmissionDto"];
export type AskStageChangeBody = components["schemas"]["CreateStageRequestDto"];
export type CreateSubmissionBody = components["schemas"]["CreateSubmissionDto"];
export type OfferLetter = components["schemas"]["OfferLetterResponse"];
export type CreateOfferLetterBody = components["schemas"]["CreateOfferLetterDto"];

/** Every key of the board starts with the module slug, then "pipeline", so one invalidation refreshes every column and the open card. */
const PIPELINE = ["candidates", "pipeline"] as const;

/** Mail attempts listed under one letter version. */
export const OFFER_EMAILS_SHOWN = 10;

/**
 * One board column: the submissions at `stage` in one of its columns (`GET /submissions?stage=&customStageId=`: a custom
 * stage's id, or `none` for the stage's base column, T-2456a), a page at a time,
 * optionally only one candidate's (`candidateId`, T-038), one status within the stage (`status`, T-1904) or one
 * origin (`origin`: vendor-sent or staff, T-2339). `pipeline: true` keeps the board's own scope for vendor-sent cards, so
 * the filter only narrows the board (T-2508); a link from Partner applications names one candidate and keeps that page's
 * scope, which may open a card outside the board (D-22494).
 * "Show more" loads the next page from the server; the column never holds an unbounded list.
 */
export function useStageColumn(
  stage: Stage,
  customStageId: string,
  q: string | undefined,
  candidateId: string | undefined,
  status?: SubmissionStatus,
  origin?: SubmissionOrigin,
) {
  const pipeline = origin === "VENDOR" && !candidateId ? true : undefined;
  return useInfiniteQuery({
    queryKey: [...PIPELINE, "column", stage, customStageId, q ?? "", candidateId ?? "", status ?? "", origin ?? ""],
    queryFn: ({ pageParam }) =>
      unwrap(api.GET("/submissions", { params: { query: { stage, customStageId, q, candidateId, status, origin, pipeline, page: pageParam, pageSize: DEFAULT_PAGE_SIZE } } })),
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

/**
 * The name on a partner application whose candidate record the caller may not open (D-22486 lets them read the application
 * only). Off while `enabled` is false.
 */
export function usePartnerCandidateName(candidateId: string, enabled: boolean) {
  return useQuery({
    queryKey: [...PIPELINE, "partner-name", candidateId],
    queryFn: async () => {
      const page = await unwrap(api.GET("/submissions", { params: { query: { origin: "VENDOR", candidateId, page: 1, pageSize: 1 } } }));
      return page.items[0]?.candidate.name ?? null;
    },
    enabled,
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

/** One page of earlier dropped attempts on the same job, newest first (`GET /submissions/:id/earlier-attempts`, T-1754). */
export function useEarlierAttempts(id: string, page: number) {
  return useQuery({
    queryKey: [...PIPELINE, "history", id, "earlier", page],
    queryFn: () =>
      unwrap(api.GET("/submissions/{id}/earlier-attempts", { params: { path: { id }, query: { page, pageSize: DEFAULT_PAGE_SIZE } } })),
  });
}

export type EditStageRemarkBody = components["schemas"]["EditStageRemarkDto"];

/** The edit history of one stage-log remark, newest first (`GET /submissions/:id/stage-changes/:changeId/edits`). Read once opened. */
export function useStageRemarkEdits(id: string, changeId: string, page: number, enabled: boolean) {
  return useQuery({
    queryKey: [...PIPELINE, "history", id, "edits", changeId, page],
    enabled,
    queryFn: () =>
      unwrap(
        api.GET("/submissions/{id}/stage-changes/{changeId}/edits", {
          params: { path: { id, changeId }, query: { page, pageSize: DEFAULT_PAGE_SIZE } },
        }),
      ),
  });
}

/** Edits a stage-log remark with a reason (`PATCH /submissions/:id/stage-changes/:changeId`); the API keeps the old text. */
export function useEditStageRemark() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, changeId, body }: { id: string; changeId: string; body: EditStageRemarkBody }) =>
      unwrap(api.PATCH("/submissions/{id}/stage-changes/{changeId}", { params: { path: { id, changeId } }, body })),
    onSettled: () => invalidateStageDependents(queryClient),
  });
}

export type UpdateClientAnswersBody = components["schemas"]["UpdateClientAnswersDto"];

/**
 * Fills or corrects the client form of a submission (`PATCH /submissions/:id/client-answers`, T-2465). Refreshes the
 * board and the open card, the candidate's notes (the change is noted there) and the Requirements client tracker.
 */
export function useUpdateClientAnswers() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, body }: { id: string; body: UpdateClientAnswersBody }) =>
      unwrap(api.PATCH("/submissions/{id}/client-answers", { params: { path: { id } }, body })),
    onSuccess: () => invalidateStageDependents(queryClient),
  });
}

/**
 * The candidate's known details the client form is filled from (`GET /submissions/:id/client-answers`, T-2564): under the
 * form's own scope, so it answers someone who may fill the form but not open the candidate. A save refreshes it.
 */
export function useClientFormBasics(id: string) {
  return useQuery({
    queryKey: [...PIPELINE, "client-form-basics", id],
    queryFn: () => unwrap(api.GET("/submissions/{id}/client-answers", { params: { path: { id } } })),
  });
}

/** Moves a submission to another stage (`POST /submissions/:id/move`); the API logs the move. */
export function useMoveSubmission() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, body }: { id: string; body: MoveSubmissionBody }) =>
      unwrap(api.POST("/submissions/{id}/move", { params: { path: { id } }, body })),
    onSettled: () => invalidateStageDependents(queryClient),
  });
}

/** A Recruiter asks for a move to Selected, Joined or Dropped, or back from Selected, Joined or, after joining, Dropped (`POST /stage-change-requests`, T-800). Nothing moves until an approver says yes. */
export function useAskStageChange() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: AskStageChangeBody) => unwrap(api.POST("/stage-change-requests", { body })),
    onSettled: () => invalidateStageDependents(queryClient),
  });
}

/**
 * Puts a candidate forward for a requirement at Interested (`POST /submissions`), and books round 1 with it when the body
 * has `interviewAt` (T-2356). Interview tracking is a stage dependent; the whole candidates prefix covers the board and the
 * open candidate's interviews and pipeline.
 */
export function useCreateSubmission() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: CreateSubmissionBody) => unwrap(api.POST("/submissions", { body })),
    onSuccess: () => invalidateStageDependents(queryClient),
  });
}

/**
 * The candidate being put forward (`GET /candidates/:id`), to show the client's fields it still lacks (T-2356). The same key
 * as the candidate detail, so saving the fields refreshes both. Off until a candidate is chosen.
 */
export function useCandidateFields(id: string | null) {
  return useQuery({
    queryKey: ["candidates", "detail", id ?? ""],
    queryFn: () => unwrap(api.GET("/candidates/{id}", { params: { path: { id: id ?? "" } } })),
    enabled: id !== null,
  });
}

/** Before putting a candidate forward: a standing or joined block and other live jobs (`GET /submissions/duplicate-check`, T-1646). A hint; the create call checks again. */
export function useDuplicateCheck(candidateId: string | null, requirementId: string | null) {
  return useQuery({
    queryKey: [...PIPELINE, "duplicate-check", candidateId ?? "", requirementId ?? ""],
    queryFn: () =>
      unwrap(api.GET("/submissions/duplicate-check", { params: { query: { candidateId: candidateId!, requirementId: requirementId ?? undefined } } })),
    enabled: candidateId !== null,
  });
}

/** Candidates in the caller's scope matching `q`, for the add picker (`GET /candidates`), a small page at a time with the next page on scroll (T-2444b). */
export function useCandidateOptions(q: string) {
  return useInfiniteQuery({
    queryKey: [...PIPELINE, "candidate-options", q],
    queryFn: ({ pageParam }) => unwrap(api.GET("/candidates", { params: { query: { q: q || undefined, page: pageParam, pageSize: PICKER_PAGE_SIZE } } })),
    initialPageParam: 1,
    getNextPageParam: nextPickerPage,
    placeholderData: keepPreviousData,
  });
}

/** One page of a candidate's offer letter versions, newest first (`GET /offer-letters?submissionId=`, T-785). */
export function useOfferLetters(submissionId: string, page: number) {
  return useQuery({
    queryKey: [...PIPELINE, "offer-letters", submissionId, page],
    queryFn: () => unwrap(api.GET("/offer-letters", { params: { query: { submissionId, page, pageSize: DEFAULT_PAGE_SIZE } } })),
    placeholderData: keepPreviousData,
  });
}

/** Saves the next version of the letter (`POST /offer-letters`). */
export function useCreateOfferLetter() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: CreateOfferLetterBody) => unwrap(api.POST("/offer-letters", { body })),
    onSuccess: () => invalidateStageDependents(queryClient),
  });
}

/** Fetches a letter's PDF through the API client and hands it to the browser as a download. */
export function useDownloadOfferLetter() {
  return useMutation({
    mutationFn: async (letter: OfferLetter) => {
      const blob = await unwrap(api.GET("/offer-letters/{id}/pdf", { params: { path: { id: letter.id } }, parseAs: "blob" }));
      saveBlob(blob, offerLetterFileName(letter));
    },
  });
}

/** The mail attempts of one letter version, latest first (`GET /offer-letters/:id/emails`, T-790). Lazy: pass `enabled` once the list is opened. */
export function useOfferLetterEmails(letterId: string, enabled: boolean) {
  return useQuery({
    queryKey: [...PIPELINE, "offer-letter-emails", letterId],
    queryFn: () => unwrap(api.GET("/offer-letters/{id}/emails", { params: { path: { id: letterId }, query: { page: 1, pageSize: OFFER_EMAILS_SHOWN } } })),
    enabled,
  });
}

/** Mails a letter version to the candidate (`POST /offer-letters/:id/email`, T-790). A refused or failed send can still be a history row, so the history reloads either way. */
export function useEmailOfferLetter() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (letter: OfferLetter) => unwrap(api.POST("/offer-letters/{id}/email", { params: { path: { id: letter.id } } })),
    onSettled: () => invalidateStageDependents(queryClient),
  });
}
