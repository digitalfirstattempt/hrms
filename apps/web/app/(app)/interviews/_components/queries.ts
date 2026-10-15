import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api/client";
import { unwrap } from "@/lib/api/errors";
import type { components } from "@/lib/api/schema";
import { INTERVIEWS } from "@/lib/interviews";

export type Interview = components["schemas"]["InterviewResponse"];
export type InterviewChange = components["schemas"]["InterviewChangeResponse"];
export type CreateInterviewBody = components["schemas"]["CreateInterviewDto"];
export type UpdateInterviewBody = components["schemas"]["UpdateInterviewDto"];

/** The list read, `useInterviews`, is in `lib/interviews.ts` (the dashboard card uses it too); its key starts with the same slug, so the writes below refresh it. A write also refreshes the pipeline, since the stage may move. */

/** The change log of one interview, newest first (`GET /interviews/:id/changes`). */
export function useInterviewChanges(id: string) {
  return useQuery({
    queryKey: [INTERVIEWS, "changes", id],
    queryFn: () => unwrap(api.GET("/interviews/{id}/changes", { params: { path: { id }, query: { page: 1, pageSize: 20 } } })),
  });
}

function useRefresh() {
  const queryClient = useQueryClient();
  return () => Promise.all([queryClient.invalidateQueries({ queryKey: [INTERVIEWS] }), queryClient.invalidateQueries({ queryKey: ["candidates"] })]);
}

export function useScheduleInterview() {
  const refresh = useRefresh();
  return useMutation({
    mutationFn: (body: CreateInterviewBody) => unwrap(api.POST("/interviews", { body })),
    onSuccess: refresh,
  });
}

/** Reschedules, changes the status or edits the details (`PATCH /interviews/:id`). */
export function useUpdateInterview() {
  const refresh = useRefresh();
  return useMutation({
    mutationFn: ({ id, body }: { id: string; body: UpdateInterviewBody }) => unwrap(api.PATCH("/interviews/{id}", { params: { path: { id } }, body })),
    onSuccess: refresh,
  });
}
