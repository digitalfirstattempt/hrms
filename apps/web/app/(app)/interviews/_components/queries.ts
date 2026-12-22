import { MAX_PAGE_SIZE } from "@fa/shared";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api/client";
import { unwrap } from "@/lib/api/errors";
import type { components } from "@/lib/api/schema";
import { shiftDay } from "@/lib/datetime";
import { INTERVIEWS } from "@/lib/interviews";
import { lastPage } from "@/lib/pagination";
import { invalidateStageDependents } from "@/lib/query-keys";

export type Interview = components["schemas"]["InterviewResponse"];
export type InterviewChange = components["schemas"]["InterviewChangeResponse"];
export type CreateInterviewBody = components["schemas"]["CreateInterviewDto"];
export type UpdateInterviewBody = components["schemas"]["UpdateInterviewDto"];

/** The list read, `useInterviews`, is in `lib/interviews.ts` (the dashboard card uses it too); its key starts with the same slug, so the writes below refresh it. A write refreshes every page that shows the submission, since the stage may move. */

/**
 * Every interview of the week that starts on `monday` that was not cancelled, Monday to Sunday in India time, soonest
 * first (T-766): the rounds the This week card counts (`outcome=ALL`, T-2508).
 * `GET /interviews?from=&to=` is read page by page at `MAX_PAGE_SIZE` until the week's `total` is in, so a busy week
 * never loses a row to the page cap; the range bounds the reads. A row seen on two pages (a write between reads) is kept once.
 */
export function useInterviewWeek(monday: string, enabled = true) {
  const from = monday;
  const to = shiftDay(monday, 6);
  return useQuery({
    queryKey: [INTERVIEWS, "week", { from, to }],
    queryFn: async () => {
      const read = (page: number) => unwrap(api.GET("/interviews", { params: { query: { from, to, outcome: "ALL", page, pageSize: MAX_PAGE_SIZE } } }));
      const first = await read(1);
      const rest = await Promise.all(Array.from({ length: lastPage(first.total, MAX_PAGE_SIZE) - 1 }, (_, i) => read(i + 2)));
      const byId = new Map([first, ...rest].flatMap((page) => page.items).map((interview) => [interview.id, interview]));
      return [...byId.values()].sort((a, b) => Date.parse(a.scheduledAt) - Date.parse(b.scheduledAt) || a.id.localeCompare(b.id));
    },
    placeholderData: keepPreviousData,
    enabled,
  });
}

/** The change log of one interview, newest first (`GET /interviews/:id/changes`). */
export function useInterviewChanges(id: string) {
  return useQuery({
    queryKey: [INTERVIEWS, "changes", id],
    queryFn: () => unwrap(api.GET("/interviews/{id}/changes", { params: { path: { id }, query: { page: 1, pageSize: 20 } } })),
  });
}

export function useScheduleInterview() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: CreateInterviewBody) => unwrap(api.POST("/interviews", { body })),
    onSuccess: () => invalidateStageDependents(queryClient),
  });
}

/** Reschedules, changes the status or edits the details (`PATCH /interviews/:id`). */
export function useUpdateInterview() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, body }: { id: string; body: UpdateInterviewBody }) => unwrap(api.PATCH("/interviews/{id}", { params: { path: { id } }, body })),
    onSuccess: () => invalidateStageDependents(queryClient),
  });
}
