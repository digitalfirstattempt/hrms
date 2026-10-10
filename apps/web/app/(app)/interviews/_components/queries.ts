import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api/client";
import { unwrap } from "@/lib/api/errors";
import type { components, operations } from "@/lib/api/schema";

export type Interview = components["schemas"]["InterviewResponse"];
export type InterviewChange = components["schemas"]["InterviewChangeResponse"];
export type CreateInterviewBody = components["schemas"]["CreateInterviewDto"];
export type UpdateInterviewBody = components["schemas"]["UpdateInterviewDto"];
export type When = NonNullable<NonNullable<operations["InterviewsController_list"]["parameters"]["query"]>["when"]>;

/** Every key of this module starts with the slug. A write also refreshes the pipeline, since the stage may move. */
const INTERVIEWS = "interviews";

/** One page of interviews (`GET /interviews?when=`). */
export function useInterviews(when: When, page: number, pageSize: number, enabled = true) {
  return useQuery({
    queryKey: [INTERVIEWS, "list", { when, page, pageSize }],
    queryFn: () => unwrap(api.GET("/interviews", { params: { query: { when, page, pageSize } } })),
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
