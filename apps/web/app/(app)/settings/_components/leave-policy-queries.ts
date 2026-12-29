import { keepPreviousData, useMutation, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api/client";
import { unwrap } from "@/lib/api/errors";
import { invalidateAttendance } from "@/lib/query-keys";
import type { components, operations } from "@/lib/api/schema";

export type LeaveType = components["schemas"]["LeaveTypeResponse"];
export type Holiday = components["schemas"]["HolidayResponse"];
export type WeeklyOffs = components["schemas"]["WeeklyOffsResponse"];
export type WeeklyOffOverride = components["schemas"]["WeeklyOffOverrideResponse"];
export type WeeklyOffOverrideInput = components["schemas"]["CreateWeeklyOffOverrideDto"];
export type CreateLeaveTypeBody = components["schemas"]["CreateLeaveTypeDto"];
export type UpdateLeaveTypeBody = components["schemas"]["UpdateLeaveTypeDto"];
export type LeavePolicyChange = components["schemas"]["LeavePolicyChangeResponse"];
export type HolidayParams = NonNullable<operations["LeavePolicyController_listHolidays"]["parameters"]["query"]>;

/** Every key of the leave policy panel starts with this, so one invalidation refreshes all three lists. */
const LEAVE_POLICY = "leave-policy";

/** The panel's own lists, and the attendance and people pages whose days and statuses follow these rules (T-2508). */
const refreshRules = (queryClient: QueryClient) => Promise.all([queryClient.invalidateQueries({ queryKey: [LEAVE_POLICY] }), invalidateAttendance(queryClient)]);

/** One page of leave types (`GET /leave-policy/types`, Owner only), by name. */
export function useLeaveTypes(page: number, pageSize: number) {
  return useQuery({
    queryKey: [LEAVE_POLICY, "types", page, pageSize],
    queryFn: () => unwrap(api.GET("/leave-policy/types", { params: { query: { page, pageSize } } })),
    placeholderData: keepPreviousData,
  });
}

export function useSaveLeaveType() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, body }: { id: string | null; body: CreateLeaveTypeBody | UpdateLeaveTypeBody }) =>
      id
        ? unwrap(api.PATCH("/leave-policy/types/{id}", { params: { path: { id } }, body: body as UpdateLeaveTypeBody }))
        : unwrap(api.POST("/leave-policy/types", { body: body as CreateLeaveTypeBody })),
    onSuccess: () => refreshRules(queryClient),
  });
}

/** One page of holidays (`GET /leave-policy/holidays`), oldest first; `year` keeps one calendar year. */
export function useHolidays(params: HolidayParams) {
  return useQuery({
    queryKey: [LEAVE_POLICY, "holidays", params],
    queryFn: () => unwrap(api.GET("/leave-policy/holidays", { params: { query: params } })),
    placeholderData: keepPreviousData,
  });
}

export function useAddHoliday() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: { date: string; name: string; departments: string[] }) => unwrap(api.POST("/leave-policy/holidays", { body })),
    onSuccess: () => refreshRules(queryClient),
  });
}

export function useDeleteHoliday() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => unwrap(api.DELETE("/leave-policy/holidays/{id}", { params: { path: { id } } })),
    onSuccess: () => refreshRules(queryClient),
  });
}

export function useWeeklyOffs() {
  return useQuery({
    queryKey: [LEAVE_POLICY, "weekly-offs"],
    queryFn: () => unwrap(api.GET("/leave-policy/weekly-offs")),
  });
}

export function useSetWeeklyOffs() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (days: number[]) => unwrap(api.PUT("/leave-policy/weekly-offs", { body: { days } })),
    onSuccess: () => refreshRules(queryClient),
  });
}

/** One page of the scoped weekly offs in force, or with `archived` the replaced and removed ones (T-2331a). */
export function useWeeklyOffOverrides(page: number, pageSize: number, archived: boolean) {
  return useQuery({
    queryKey: [LEAVE_POLICY, "weekly-off-overrides", archived, page, pageSize],
    queryFn: () => unwrap(api.GET("/leave-policy/weekly-off-overrides", { params: { query: { page, pageSize, archived } } })),
    placeholderData: keepPreviousData,
  });
}

export function useAddWeeklyOffOverride() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: WeeklyOffOverrideInput) => unwrap(api.POST("/leave-policy/weekly-off-overrides", { body })),
    onSuccess: () => refreshRules(queryClient),
  });
}

export function useArchiveWeeklyOffOverride() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => unwrap(api.POST("/leave-policy/weekly-off-overrides/{id}/archive", { params: { path: { id } } })),
    onSuccess: () => refreshRules(queryClient),
  });
}

/** One page of the change log (`GET /leave-policy/changes`, Owner only), newest first; `subject` keeps one kind. */
export function useLeavePolicyChanges(subject: LeavePolicyChange["subject"] | undefined, page: number, pageSize: number) {
  return useQuery({
    queryKey: [LEAVE_POLICY, "changes", subject ?? "all", page, pageSize],
    queryFn: () => unwrap(api.GET("/leave-policy/changes", { params: { query: { subject, page, pageSize } } })),
    placeholderData: keepPreviousData,
  });
}
