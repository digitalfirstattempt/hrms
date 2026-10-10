import { keepPreviousData, type QueryClient, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api/client";
import { unwrap } from "@/lib/api/errors";
import type { components, operations } from "@/lib/api/schema";
import { TASK_WRITE_KEYS } from "./task-writes";

export type Task = components["schemas"]["TaskResponse"];
export type Meeting = components["schemas"]["MeetingResponse"];
export type Assignee = components["schemas"]["AssigneeOption"];
export type CreateTaskBody = components["schemas"]["CreateTaskDto"];
export type UpdateTaskBody = components["schemas"]["UpdateTaskDto"];
export type CreateMeetingBody = components["schemas"]["CreateMeetingDto"];
export type UpdateMeetingBody = components["schemas"]["UpdateMeetingDto"];
export type TaskListParams = NonNullable<operations["TasksController_list"]["parameters"]["query"]>;
export type MeetingListParams = NonNullable<operations["MeetingsController_list"]["parameters"]["query"]>;
export type TaskView = NonNullable<TaskListParams["view"]>;
export type MeetingWhen = NonNullable<MeetingListParams["when"]>;

/** Every key of this module starts with the slug. */
const TASKS = "tasks";

/** One page of tasks (`GET /tasks`). */
export function useTasks(params: TaskListParams) {
  return useQuery({
    queryKey: [TASKS, "list", params],
    queryFn: () => unwrap(api.GET("/tasks", { params: { query: params } })),
    placeholderData: keepPreviousData,
  });
}

/** People the signed-in user may give tasks to or invite (`GET /tasks/assignees`), first page by name. */
export function useAssignees(q: string, pageSize: number) {
  return useQuery({
    queryKey: [TASKS, "assignees", q, pageSize],
    queryFn: () => unwrap(api.GET("/tasks/assignees", { params: { query: { q: q || undefined, pageSize } } })),
    placeholderData: keepPreviousData,
  });
}

/** A task write refreshes the Tasks and Follow-ups modules (follow-ups are tasks). */
function invalidateTaskWrites(queryClient: QueryClient) {
  return Promise.all(TASK_WRITE_KEYS.map((queryKey) => queryClient.invalidateQueries({ queryKey })));
}

export function useCreateTask() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: CreateTaskBody) => unwrap(api.POST("/tasks", { body })),
    onSuccess: () => invalidateTaskWrites(queryClient),
  });
}

export function useUpdateTask() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, body }: { id: string; body: UpdateTaskBody }) =>
      unwrap(api.PATCH("/tasks/{id}", { params: { path: { id } }, body })),
    onSuccess: () => invalidateTaskWrites(queryClient),
  });
}

export function useArchiveTask() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => unwrap(api.POST("/tasks/{id}/archive", { params: { path: { id } } })),
    onSuccess: () => invalidateTaskWrites(queryClient),
  });
}

/** One page of meetings (`GET /meetings`), upcoming soonest first or past most recent first. */
export function useMeetings(params: MeetingListParams) {
  return useQuery({
    queryKey: [TASKS, "meetings", params],
    queryFn: () => unwrap(api.GET("/meetings", { params: { query: params } })),
    placeholderData: keepPreviousData,
  });
}

export function useCreateMeeting() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: CreateMeetingBody) => unwrap(api.POST("/meetings", { body })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [TASKS, "meetings"] }),
  });
}

export function useUpdateMeeting() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, body }: { id: string; body: UpdateMeetingBody }) =>
      unwrap(api.PATCH("/meetings/{id}", { params: { path: { id } }, body })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [TASKS, "meetings"] }),
  });
}

/** Cancels a meeting (`POST /meetings/:id/archive`). */
export function useCancelMeeting() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => unwrap(api.POST("/meetings/{id}/archive", { params: { path: { id } } })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [TASKS, "meetings"] }),
  });
}
