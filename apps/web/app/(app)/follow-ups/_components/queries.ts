import { keepPreviousData, useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { nextPickerPage, PICKER_PAGE_SIZE } from "@/components/patterns/option-picker";
import { api } from "@/lib/api/client";
import { unwrap } from "@/lib/api/errors";
import type { components, operations } from "@/lib/api/schema";

/** A follow-up is a task of kind `FOLLOW_UP` (D-019). */
export type FollowUp = components["schemas"]["TaskResponse"];
export type FollowUpBody = components["schemas"]["CreateTaskDto"];
/** The candidate a follow-up is about: `TaskResponse.candidate`, also what the picker hands back. */
export type FollowUpCandidate = components["schemas"]["TaskCandidate"];
export type DueWindow = NonNullable<NonNullable<operations["TasksController_list"]["parameters"]["query"]>["due"]>;

/** Every key of this module starts with the slug. Follow-ups are tasks, so writes also refresh the Tasks module. */
const FOLLOW_UPS = "follow-ups";
const TASKS = "tasks";

/** The signed-in user's follow-ups in one due window (`GET /tasks?kind=FOLLOW_UP&view=MINE`). */
export function useFollowUps(due: DueWindow, page: number, pageSize: number, enabled: boolean) {
  return useQuery({
    queryKey: [FOLLOW_UPS, "list", { due, page, pageSize }],
    queryFn: () => unwrap(api.GET("/tasks", { params: { query: { kind: "FOLLOW_UP", view: "MINE", due, page, pageSize } } })),
    placeholderData: keepPreviousData,
    enabled,
  });
}

/** Candidates the caller can see, for the picker (`GET /candidates?q=`, a small page at a time with the next page on scroll, T-2444b). */
export function useCandidateSearch(q: string) {
  return useInfiniteQuery({
    queryKey: [FOLLOW_UPS, "candidate-search", q],
    queryFn: ({ pageParam }) => unwrap(api.GET("/candidates", { params: { query: { q: q || undefined, page: pageParam, pageSize: PICKER_PAGE_SIZE } } })),
    initialPageParam: 1,
    getNextPageParam: nextPickerPage,
    placeholderData: keepPreviousData,
  });
}

export function useCreateFollowUp() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: Omit<FollowUpBody, "kind" | "assigneeId">) => unwrap(api.POST("/tasks", { body: { ...body, kind: "FOLLOW_UP" } })),
    onSuccess: () => Promise.all([queryClient.invalidateQueries({ queryKey: [FOLLOW_UPS] }), queryClient.invalidateQueries({ queryKey: [TASKS] })]),
  });
}

/** Marks a follow-up done (or open again). */
export function useSetFollowUpDone() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, done }: { id: string; done: boolean }) =>
      unwrap(api.PATCH("/tasks/{id}", { params: { path: { id } }, body: { status: done ? "DONE" : "TODO" } })),
    onSuccess: () => Promise.all([queryClient.invalidateQueries({ queryKey: [FOLLOW_UPS] }), queryClient.invalidateQueries({ queryKey: [TASKS] })]),
  });
}
