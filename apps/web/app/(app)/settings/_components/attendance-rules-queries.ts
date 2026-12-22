import { keepPreviousData, useMutation, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api/client";
import { unwrap } from "@/lib/api/errors";
import { invalidateAttendance } from "@/lib/query-keys";
import type { components } from "@/lib/api/schema";

const RULES = "attendance-rules";

/** The panel's own lists, and the attendance and people pages whose days and statuses follow these rules (T-2508). */
const refreshRules = (queryClient: QueryClient) => Promise.all([queryClient.invalidateQueries({ queryKey: [RULES] }), invalidateAttendance(queryClient)]);

export type AttendanceRule = components["schemas"]["AttendanceRuleResponse"];
export type AttendanceRuleInput = components["schemas"]["CreateAttendanceRuleDto"];

/** One page of the live scoped attendance rule sets, or with `archived` the replaced and removed ones (T-2149). */
export function useAttendanceRules(page: number, pageSize: number, archived: boolean) {
  return useQuery({
    queryKey: [RULES, "list", archived, page, pageSize],
    queryFn: () => unwrap(api.GET("/attendance-rules", { params: { query: { page, pageSize, archived } } })),
    placeholderData: keepPreviousData,
  });
}

/** The rules one person works under and where each comes from (`GET /attendance-rules/effective`). */
export function useEffectiveAttendanceRules(userId: string | null) {
  return useQuery({
    queryKey: [RULES, "effective", userId],
    queryFn: () => unwrap(api.GET("/attendance-rules/effective", { params: { query: { userId: userId ?? "" } } })),
    enabled: userId !== null,
  });
}

export function useAddAttendanceRule() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: AttendanceRuleInput) => unwrap(api.POST("/attendance-rules", { body })),
    onSuccess: () => refreshRules(queryClient),
  });
}

export function useArchiveAttendanceRule() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => unwrap(api.POST("/attendance-rules/{id}/archive", { params: { path: { id } } })),
    onSuccess: () => refreshRules(queryClient),
  });
}
