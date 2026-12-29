import type { ReportKind } from "@fa/shared";
import { keepPreviousData, useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { nextPickerPage, PICKER_PAGE_SIZE } from "@/components/patterns/option-picker";
import { api } from "@/lib/api/client";
import { unwrap } from "@/lib/api/errors";
import type { components } from "@/lib/api/schema";

export type Schedule = components["schemas"]["ScheduledReportResponse"];
export type CreateScheduleBody = components["schemas"]["CreateScheduledReportDto"];
export type ScheduleRecipient = components["schemas"]["PersonSummary"];

/** Every key of the Schedules tab starts with these two segments, so one invalidation refreshes the list. */
const SCHEDULES = ["reports", "schedules"] as const;

/** One page of the caller's schedules (`GET /scheduled-reports`): the Owner's holds everyone's. */
export function useSchedules(params: { page: number; pageSize: number }) {
  return useQuery({
    queryKey: [...SCHEDULES, "list", params],
    queryFn: () => unwrap(api.GET("/scheduled-reports", { params: { query: params } })),
    placeholderData: keepPreviousData,
  });
}

/** The people the caller may mail a report to (`GET /scheduled-reports/recipients`), for one report when `report` names it, a small page at a time with the next page on scroll (T-2444b). */
export function useScheduleRecipients(q: string, report: { kind?: ReportKind; builderReportId?: string }) {
  return useInfiniteQuery({
    queryKey: [...SCHEDULES, "recipients", report, q],
    queryFn: ({ pageParam }) => unwrap(api.GET("/scheduled-reports/recipients", { params: { query: { q: q || undefined, ...report, page: pageParam, pageSize: PICKER_PAGE_SIZE } } })),
    initialPageParam: 1,
    getNextPageParam: nextPickerPage,
    placeholderData: keepPreviousData,
  });
}

export function useCreateSchedule() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: CreateScheduleBody) => unwrap(api.POST("/scheduled-reports", { body })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: SCHEDULES }),
  });
}

/** Pause, resume or delete (archive) one schedule; each answers the schedule as it is now. */
export function useChangeSchedule() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, action }: { id: string; action: "pause" | "resume" | "archive" }) =>
      unwrap(api.POST(`/scheduled-reports/{id}/${action}`, { params: { path: { id } } })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: SCHEDULES }),
  });
}
