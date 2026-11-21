import { attendanceExportFileName, type BreakCategory } from "@fa/shared";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api/client";
import { unwrap } from "@/lib/api/errors";
import type { components, operations } from "@/lib/api/schema";
import { saveBlob } from "@/lib/save-blob";

export { useTodayAttendance, type TodayAttendance } from "@/lib/attendance";
export type AttendanceDay = components["schemas"]["AttendanceResponse"];
export type PresenceRow = components["schemas"]["PresenceResponse"];
export type TeamAttendanceRow = components["schemas"]["TeamAttendanceRow"];
export type Leave = components["schemas"]["LeaveResponse"];
export type LeaveBalance = components["schemas"]["LeaveBalanceResponse"];
export type CreateLeaveBody = components["schemas"]["CreateLeaveDto"];
export type AttendanceMonth = components["schemas"]["AttendanceMonthResponse"];
export type AttendanceMonthDay = components["schemas"]["AttendanceMonthDay"];
export type AttendanceMonthParams = NonNullable<operations["AttendanceController_month"]["parameters"]["query"]>;
export type AttendanceListParams = NonNullable<operations["AttendanceController_list"]["parameters"]["query"]>;
export type TeamAttendanceParams = NonNullable<operations["AttendanceController_team"]["parameters"]["query"]>;
export type PresenceParams = NonNullable<operations["AttendanceController_presenceBoard"]["parameters"]["query"]>;
export type LeaveListParams = NonNullable<operations["LeavesController_list"]["parameters"]["query"]>;
export type AttendanceImportResult = components["schemas"]["AttendanceImportResponse"];
export type AttendanceImportProblem = components["schemas"]["AttendanceImportProblem"];
export type Shortfall =components["schemas"]["ShortfallResponse"];
export type ShortfallListParams = NonNullable<operations["ShortfallsController_list"]["parameters"]["query"]>;

/**
 * Downloads the attendance CSV (T-2043): one row per person for a day (`GET /attendance/export/day`) or the month's
 * totals per person (`GET /attendance/export/month`). Owner and Manager; the API applies the scope.
 */
export function useExportAttendance() {
  return useMutation({
    mutationFn: async (target: { date: string } | { month: string }) => {
      const blob =
        "date" in target
          ? await unwrap(api.GET("/attendance/export/day", { params: { query: { date: target.date } }, parseAs: "blob" }))
          : await unwrap(api.GET("/attendance/export/month", { params: { query: { month: target.month } }, parseAs: "blob" }));
      saveBlob(blob, attendanceExportFileName("date" in target ? target.date : target.month));
    },
  });
}

/** One page of active-hours shortfalls in the caller's scope (`GET /attendance/shortfalls`, T-1634). Leads only. */
export function useShortfalls(params: ShortfallListParams) {
  return useQuery({
    queryKey: [ATTENDANCE, "shortfalls", params],
    queryFn: () => unwrap(api.GET("/attendance/shortfalls", { params: { query: params } })),
    placeholderData: keepPreviousData,
  });
}

/** Approve (the day counts as a half day, D-1726) or reject; both need a remark. */
export function useDecideShortfall() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, action, note }: { id: string; action: "approve" | "reject"; note: string }) =>
      action === "approve"
        ? unwrap(api.POST("/attendance/shortfalls/{id}/approve", { params: { path: { id } }, body: { note } }))
        : unwrap(api.POST("/attendance/shortfalls/{id}/reject", { params: { path: { id } }, body: { note } })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [ATTENDANCE] }),
  });
}

/** Every key of this module starts with the slug, so one invalidation refreshes check-ins, the board and leave. */
const ATTENDANCE = "attendance";

/** Check in or out. Both answer the new `today`. */
export function useCheck() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (action: "in" | "out") =>
      action === "in" ? unwrap(api.POST("/attendance/check-in")) : unwrap(api.POST("/attendance/check-out")),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [ATTENDANCE] }),
  });
}

/** Start a break of a category (T-1690: break, lunch or tea), or end the open one, on today's check-in (T-798). Both answer the new `today`. */
export function useBreak() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (action: { start: BreakCategory } | "end") =>
      action === "end"
        ? unwrap(api.POST("/attendance/break/end"))
        : unwrap(api.POST("/attendance/break/start", { body: { category: action.start } })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [ATTENDANCE] }),
  });
}

/** How often the Live board re-reads presence while its tab is visible. The route is passive, so polling is not activity. */
const PRESENCE_POLL_MS = 30_000;

/** One page of who is online, idle or on a break right now (`GET /attendance/presence`, T-798). Leads only. */
export function usePresence(params: PresenceParams) {
  return useQuery({
    queryKey: [ATTENDANCE, "presence", params],
    queryFn: () => unwrap(api.GET("/attendance/presence", { params: { query: params } })),
    placeholderData: keepPreviousData,
    refetchInterval: PRESENCE_POLL_MS,
  });
}

/** One page of attendance days (`GET /attendance`). */
export function useAttendanceDays(params: AttendanceListParams) {
  return useQuery({
    queryKey: [ATTENDANCE, "days", params],
    queryFn: () => unwrap(api.GET("/attendance", { params: { query: params } })),
    placeholderData: keepPreviousData,
  });
}

/** One person's calendar month (`GET /attendance/month`): a day per row plus totals from the same rows. */
export function useAttendanceMonth(params: AttendanceMonthParams) {
  return useQuery({
    queryKey: [ATTENDANCE, "month", params],
    queryFn: () => unwrap(api.GET("/attendance/month", { params: { query: params } })),
    placeholderData: keepPreviousData,
  });
}

/** One page of the team board for a day (`GET /attendance/team`). Leads only. */
export function useTeamAttendance(params: TeamAttendanceParams) {
  return useQuery({
    queryKey: [ATTENDANCE, "team", params],
    queryFn: () => unwrap(api.GET("/attendance/team", { params: { query: params } })),
    placeholderData: keepPreviousData,
  });
}

/** One page of leave requests (`GET /leaves`). */
export function useLeaves(params: LeaveListParams) {
  return useQuery({
    queryKey: [ATTENDANCE, "leaves", params],
    queryFn: () => unwrap(api.GET("/leaves", { params: { query: params } })),
    placeholderData: keepPreviousData,
  });
}

/** The caller's yearly balance on every leave type in use (`GET /leaves/balances`, T-419). A handful of types, so one page of 100. */
export function useLeaveBalances() {
  return useQuery({
    queryKey: [ATTENDANCE, "leave-balances"],
    queryFn: () => unwrap(api.GET("/leaves/balances", { params: { query: { pageSize: 100 } } })),
  });
}

export function useCreateLeave() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: CreateLeaveBody) => unwrap(api.POST("/leaves", { body })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [ATTENDANCE] }),
  });
}

/** Approve (note optional), reject (note required) or cancel (own leave, note optional). */
export function useChangeLeave() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, action, note }: { id: string; action: "approve" | "reject" | "cancel"; note: string }) => {
      const params = { path: { id } };
      if (action === "reject") return unwrap(api.POST("/leaves/{id}/reject", { params, body: { note } }));
      if (action === "approve") return unwrap(api.POST("/leaves/{id}/approve", { params, body: { note: note || null } }));
      return unwrap(api.POST("/leaves/{id}/cancel", { params, body: { note: note || null } }));
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [ATTENDANCE] }),
  });
}

/** Imports attendance days from a CSV file (`POST /attendance/import`, multipart field `file`). Rejected rows come back in the result, not as an error. */
export function useImportAttendance() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (file: File) =>
      unwrap(
        api.POST("/attendance/import", {
          // The generated type only knows the field exists; the real body is the form below. No Content-Type: the browser adds the boundary.
          body: { file: "" },
          bodySerializer: () => {
            const form = new FormData();
            form.append("file", file);
            return form;
          },
        }),
      ),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [ATTENDANCE] }),
  });
}

/** Checks an attendance CSV without saving anything (`POST /attendance/import?dryRun=true`, T-2319): the same rejected rows as the import, no days written. */
export function useCheckAttendanceImport() {
  return useMutation({
    mutationFn: (file: File) =>
      unwrap(
        api.POST("/attendance/import", {
          params: { query: { dryRun: true } },
          body: { file: "" },
          bodySerializer: () => {
            const form = new FormData();
            form.append("file", file);
            return form;
          },
        }),
      ),
  });
}
