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
export type JoiningDocument = components["schemas"]["JoiningDocumentResponse"];

/** Every key of this module starts with the slug. */
const JOININGS = "joinings";

/** One page of joinings in a month or on one day (`GET /joinings?month=` or `from` / `to`), soonest date first; `status` narrows it (T-2061). */
export function useJoinings(filter: JoiningsFilter, status: JoiningStatus | null, page: number, pageSize: number, enabled = true) {
  const query = { ...filter, ...(status ? { status } : {}), page, pageSize };
  return useQuery({
    queryKey: [JOININGS, "list", query],
    queryFn: () => unwrap(api.GET("/joinings", { params: { query } })),
    placeholderData: keepPreviousData,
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

/** Emails the people on an open case by hand (`POST /replacement-cases/:id/email-reminder`); the list then shows who sent it last. */
export function useEmailReplacementReminder() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => unwrap(api.POST("/replacement-cases/{id}/email-reminder", { params: { path: { id } } })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [JOININGS, "replacement-cases"] }),
  });
}
