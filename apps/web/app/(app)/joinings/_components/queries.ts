import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api/client";
import { unwrap } from "@/lib/api/errors";
import type { components } from "@/lib/api/schema";
import type { JoiningStatus } from "@fa/shared";
import { invalidateStageDependents } from "@/lib/query-keys";
import type { JoiningsFilter } from "./views";

export type Joining = components["schemas"]["JoiningResponse"];
export type CreateJoiningBody = components["schemas"]["CreateJoiningDto"];
export type UpdateJoiningBody = components["schemas"]["UpdateJoiningDto"];
export type MoveSubmissionBody = components["schemas"]["MoveSubmissionDto"];
export type JoiningCounts = components["schemas"]["JoiningCountsResponse"];
export type JoiningDocument = components["schemas"]["JoiningDocumentResponse"];

/** Every key of this module starts with the slug. */
const JOININGS = "joinings";

/**
 * One page of joinings in a month or on one day (`GET /joinings?month=` or `from` / `to`), soonest date first; `status`
 * narrows it (T-2061), and `billed` to placements on an in-force invoice or on none (T-2464).
 */
export function useJoinings(filter: JoiningsFilter, status: JoiningStatus | null, page: number, pageSize: number, enabled = true, billed: boolean | null = null) {
  const query = { ...filter, ...(status ? { status } : {}), ...(billed === null ? {} : { billed }), page, pageSize };
  return useQuery({
    queryKey: [JOININGS, "list", query],
    queryFn: () => unwrap(api.GET("/joinings", { params: { query } })),
    placeholderData: keepPreviousData,
    enabled,
  });
}

/**
 * The numbers of the KPI strip (`GET /joinings/counts?month=`, T-2434, T-2463): the totals of the Today, This week, Due
 * for joining, Joined and Dropped views of `month`, the ratio and the period before. Under `[joinings, counts]`, so every
 * joinings invalidation refreshes them.
 */
export function useJoiningCounts(month: string, enabled = true) {
  return useQuery({
    queryKey: [JOININGS, "counts", month],
    queryFn: () => unwrap(api.GET("/joinings/counts", { params: { query: { month } } })),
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
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [JOININGS] }),
  });
}

/** Moves the joining date (`PATCH /joinings/:id`). */
export function useMoveJoining() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, body }: { id: string; body: UpdateJoiningBody }) => unwrap(api.PATCH("/joinings/{id}", { params: { path: { id } }, body })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [JOININGS] }),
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
    onSettled: () => {
      invalidateStageDependents(queryClient);
      return queryClient.invalidateQueries({ queryKey: [JOININGS] });
    },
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
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [JOININGS] }),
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
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [JOININGS, "replacement-cases"] }),
  });
}

/** Opens the replacement case of a dropped placement (`POST /replacement-cases`, T-1699); the API checks the clause. */
export function useOpenReplacementCase() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (joiningId: string) => unwrap(api.POST("/replacement-cases", { body: { joiningId } })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [JOININGS] }),
  });
}

/** Links the replacement's joining and closes the case (`POST /replacement-cases/:id/link`). */
export function useLinkReplacement() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, replacementJoiningId }: { id: string; replacementJoiningId: string }) =>
      unwrap(api.POST("/replacement-cases/{id}/link", { params: { path: { id } }, body: { replacementJoiningId } })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [JOININGS] }),
  });
}

/** Calls a case off with a reason (`POST /replacement-cases/:id/cancel`). */
export function useCancelReplacementCase() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, reason }: { id: string; reason: string }) =>
      unwrap(api.POST("/replacement-cases/{id}/cancel", { params: { path: { id } }, body: { reason } })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [JOININGS] }),
  });
}

/**
 * Placements matching `q` that can replace a dropped one at `clientId` (T-2102): Joined now and not already a replacement
 * (`GET /joinings?clientId=&replacementChoice=true`). The API checks the same again on Link.
 */
export function useReplacementChoices(clientId: string, q: string, enabled: boolean) {
  return useQuery({
    queryKey: [JOININGS, "replacement-choices", clientId, q],
    queryFn: async () =>
      (await unwrap(api.GET("/joinings", { params: { query: { clientId, replacementChoice: true, q: q || undefined, page: 1, pageSize: 20 } } }))).items,
    enabled,
  });
}
