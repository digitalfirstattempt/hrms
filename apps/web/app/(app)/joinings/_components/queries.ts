import { keepPreviousData, useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { nextPickerPage, PICKER_PAGE_SIZE } from "@/components/patterns/option-picker";
import { api } from "@/lib/api/client";
import { unwrap } from "@/lib/api/errors";
import type { components } from "@/lib/api/schema";
import { invalidateStageDependents } from "@/lib/query-keys";
import type { JoiningsQuery } from "./views";

export type Joining = components["schemas"]["JoiningResponse"];
export type CreateJoiningBody = components["schemas"]["CreateJoiningDto"];
export type UpdateJoiningBody = components["schemas"]["UpdateJoiningDto"];
export type MoveSubmissionBody = components["schemas"]["MoveSubmissionDto"];
export type JoiningCounts = components["schemas"]["JoiningCountsResponse"];
export type JoiningDocument = components["schemas"]["JoiningDocumentResponse"];

/** Every key of this module starts with the slug. */
const JOININGS = "joinings";

/** One page of joinings with the money totals of the whole filter (`GET /joinings`); the page builds `query` with `joiningsQuery`. */
export function useJoinings(query: JoiningsQuery, enabled = true) {
  return useQuery({
    queryKey: [JOININGS, "list", query],
    queryFn: () => unwrap(api.GET("/joinings", { params: { query } })),
    placeholderData: keepPreviousData,
    enabled,
  });
}

/**
 * The numbers of the KPI strip (`GET /joinings/counts?month=`, T-2434, T-2463): the totals of the Today, This week, Due
 * for joining, Joined and Dropped views of `month`, the ratio and the period before, for one client when
 * `clientId` is given (T-2562). Under `[joinings, counts]`, so every
 * joinings invalidation refreshes them.
 */
export function useJoiningCounts(month: string, clientId: string | undefined, enabled = true) {
  const query = clientId ? { month, clientId } : { month };
  return useQuery({
    queryKey: [JOININGS, "counts", query],
    queryFn: () => unwrap(api.GET("/joinings/counts", { params: { query } })),
    enabled,
  });
}

/** The change log of one joining, newest first (`GET /joinings/:id/changes`). */
export function useJoiningChanges(id: string) {
  return useQuery({
    queryKey: [JOININGS, "changes", id],
    queryFn: () => unwrap(api.GET("/joinings/{id}/changes", { params: { path: { id }, query: { page: 1, pageSize: 20 } } })),
  });
}

export function useScheduleJoining() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: CreateJoiningBody) => unwrap(api.POST("/joinings", { body })),
    onSuccess: () => invalidateStageDependents(queryClient),
  });
}

/** Moves the joining date (`PATCH /joinings/:id`). */
export function useMoveJoining() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, body }: { id: string; body: UpdateJoiningBody }) => unwrap(api.PATCH("/joinings/{id}", { params: { path: { id } }, body })),
    onSuccess: () => invalidateStageDependents(queryClient),
  });
}

/**
 * Moves the joining's candidate to Joined or Dropped from the joining sheet (`POST /submissions/:id/move`, T-2061): the
 * same move as the pipeline, so its stage log, payouts and notices follow. Lists that show the stage refresh too.
 */
export function useMoveJoiningStage() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ submissionId, body }: { submissionId: string; body: MoveSubmissionBody }) =>
      unwrap(api.POST("/submissions/{id}/move", { params: { path: { id: submissionId } }, body })),
    onSettled: () => invalidateStageDependents(queryClient),
  });
}

/** The joining kit of one joining (`GET /joinings/:id/documents`): every document on the list and where it stands. */
export function useJoiningDocuments(id: string) {
  return useQuery({
    queryKey: [JOININGS, "documents", id],
    queryFn: () => unwrap(api.GET("/joinings/{id}/documents", { params: { path: { id } } })),
  });
}

/**
 * The three payouts of one joining (`GET /joinings/:id/payouts`, T-2366): the API leaves the client fee and vendor
 * payout out for a role that may not see them, so only the keys present are shown.
 */
export function useJoiningPayouts(id: string) {
  return useQuery({
    queryKey: [JOININGS, "payouts", id],
    queryFn: () => unwrap(api.GET("/joinings/{id}/payouts", { params: { path: { id } } })),
  });
}

/** Sets one document to Pending, Received or Waived (`PATCH /joinings/:id/documents/:documentType`); the list's pending counts refresh too. */
export function useSetJoiningDocument(id: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ documentType, status }: Pick<JoiningDocument, "documentType" | "status">) =>
      unwrap(api.PATCH("/joinings/{id}/documents/{documentType}", { params: { path: { id, documentType } }, body: { status } })),
    onSuccess: () => invalidateStageDependents(queryClient),
  });
}

export type ReplacementCase = components["schemas"]["ReplacementCaseResponse"];

/** One page of replacement cases (`GET /replacement-cases`), open ones first. */
export function useReplacementCases(page: number, pageSize: number, enabled = true) {
  return useQuery({
    queryKey: [JOININGS, "replacement-cases", { page, pageSize }],
    queryFn: () => unwrap(api.GET("/replacement-cases", { params: { query: { page, pageSize } } })),
    placeholderData: keepPreviousData,
    enabled,
  });
}

export type ReplacementReminderAttempt = components["schemas"]["ReplacementReminderAttempt"];

/** Every reminder email attempt of a case, newest first (`GET /replacement-cases/:id/emails`, T-1804). */
export function useReplacementEmails(id: string, page: number, pageSize: number) {
  return useQuery({
    queryKey: [JOININGS, "replacement-cases", id, "emails", { page, pageSize }],
    queryFn: () => unwrap(api.GET("/replacement-cases/{id}/emails", { params: { path: { id }, query: { page, pageSize } } })),
    placeholderData: keepPreviousData,
  });
}

/** Emails the people on an open case by hand (`POST /replacement-cases/:id/email-reminder`); the list then shows who sent it last. */
export function useEmailReplacementReminder() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => unwrap(api.POST("/replacement-cases/{id}/email-reminder", { params: { path: { id } } })),
    onSuccess: () => invalidateStageDependents(queryClient),
  });
}

/** Opens the replacement case of a dropped placement (`POST /replacement-cases`, T-1699); the API checks the clause. */
export function useOpenReplacementCase() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (joiningId: string) => unwrap(api.POST("/replacement-cases", { body: { joiningId } })),
    onSuccess: () => invalidateStageDependents(queryClient),
  });
}

/** Links the replacement's joining and closes the case (`POST /replacement-cases/:id/link`). */
export function useLinkReplacement() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, replacementJoiningId }: { id: string; replacementJoiningId: string }) =>
      unwrap(api.POST("/replacement-cases/{id}/link", { params: { path: { id } }, body: { replacementJoiningId } })),
    onSuccess: () => invalidateStageDependents(queryClient),
  });
}

/** Calls a case off with a reason (`POST /replacement-cases/:id/cancel`). */
export function useCancelReplacementCase() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, reason }: { id: string; reason: string }) =>
      unwrap(api.POST("/replacement-cases/{id}/cancel", { params: { path: { id } }, body: { reason } })),
    onSuccess: () => invalidateStageDependents(queryClient),
  });
}

/**
 * Placements matching `q` that can replace a dropped one at `clientId` (T-2102): Joined now and not already a replacement
 * (`GET /joinings?clientId=&replacementChoice=true`), a small page at a time with the next page on scroll (T-2444b). The API checks the same again on Link.
 */
export function useReplacementChoices(clientId: string, q: string) {
  return useInfiniteQuery({
    queryKey: [JOININGS, "replacement-choices", clientId, q],
    queryFn: ({ pageParam }) => unwrap(api.GET("/joinings", { params: { query: { q: q || undefined, clientId, replacementChoice: true, page: pageParam, pageSize: PICKER_PAGE_SIZE } } })),
    initialPageParam: 1,
    getNextPageParam: nextPickerPage,
    placeholderData: keepPreviousData,
  });
}
