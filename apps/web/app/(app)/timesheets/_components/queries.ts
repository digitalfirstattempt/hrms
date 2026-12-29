import { keepPreviousData, useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { nextPickerPage, PICKER_PAGE_SIZE } from "@/components/patterns/option-picker";
import { api } from "@/lib/api/client";
import { unwrap } from "@/lib/api/errors";
import { invalidateTimesheets } from "@/lib/query-keys";
import type { components, operations } from "@/lib/api/schema";

export type TimesheetRow = components["schemas"]["TimesheetSummaryRow"];
export type Timesheet = components["schemas"]["TimesheetResponse"];
export type TimesheetDay = components["schemas"]["TimesheetDay"];
export type TimesheetDayInput = components["schemas"]["TimesheetDayInput"];
export type TimesheetListParams = NonNullable<operations["TimesheetsController_list"]["parameters"]["query"]>;

/** Every key of this module starts with the slug, so one invalidation refreshes the list and the open sheet. */
const TIMESHEETS = "timesheets";

/** One page of timesheets (`GET /timesheets`). The previous page stays on screen while the next loads. */
export function useTimesheets(params: TimesheetListParams, enabled = true) {
  return useQuery({
    enabled,
    queryKey: [TIMESHEETS, "list", params],
    queryFn: () => unwrap(api.GET("/timesheets", { params: { query: params } })),
    placeholderData: keepPreviousData,
  });
}

/** One timesheet with its days, evidence and steps (`GET /timesheets/:id`). */
export function useTimesheet(id: string | null) {
  return useQuery({
    queryKey: [TIMESHEETS, "one", id],
    queryFn: () => unwrap(api.GET("/timesheets/{id}", { params: { path: { id: id as string } } })),
    enabled: id !== null,
  });
}

/** Deployments to start a timesheet for (`GET /deployments`), matched by employee, site, branch or department; a small page at a time with the next page on scroll (T-2444b). */
export function useTimesheetDeployments(q: string) {
  return useInfiniteQuery({
    queryKey: [TIMESHEETS, "deployments", q],
    queryFn: ({ pageParam }) => unwrap(api.GET("/deployments", { params: { query: { q: q || undefined, page: pageParam, pageSize: PICKER_PAGE_SIZE } } })),
    initialPageParam: 1,
    getNextPageParam: nextPickerPage,
    placeholderData: keepPreviousData,
  });
}

export type MissingTimesheetRow = components["schemas"]["MissingTimesheetRow"];
export type MissingTimesheetParams = NonNullable<operations["TimesheetsController_missing"]["parameters"]["query"]>;

/** Deployed staff with no client-approved timesheet for a month (`GET /timesheets/missing`, Owner and Manager). */
export function useMissingTimesheets(params: MissingTimesheetParams) {
  return useQuery({
    queryKey: [TIMESHEETS, "missing", params],
    queryFn: () => unwrap(api.GET("/timesheets/missing", { params: { query: params } })),
    placeholderData: keepPreviousData,
  });
}

function useRefresh() {
  const queryClient = useQueryClient();
  return () => invalidateTimesheets(queryClient);
}

export function useCreateTimesheet() {
  const refresh = useRefresh();
  return useMutation({
    mutationFn: (body: { deploymentId: string; month: string }) => unwrap(api.POST("/timesheets", { body })),
    onSuccess: refresh,
  });
}

/** Records or imports days on a draft (`PUT /timesheets/:id/days`). */
export function useSaveTimesheetDays() {
  const refresh = useRefresh();
  return useMutation({
    mutationFn: ({ id, days }: { id: string; days: TimesheetDayInput[] }) => unwrap(api.PUT("/timesheets/{id}/days", { params: { path: { id } }, body: { days } })),
    onSuccess: refresh,
  });
}

export function useVerifyTimesheet() {
  const refresh = useRefresh();
  return useMutation({
    mutationFn: ({ id, note }: { id: string; note: string }) => unwrap(api.POST("/timesheets/{id}/verify", { params: { path: { id } }, body: { note: note || null } })),
    onSuccess: refresh,
  });
}

export function useReopenTimesheet() {
  const refresh = useRefresh();
  return useMutation({
    mutationFn: ({ id, note }: { id: string; note: string }) => unwrap(api.POST("/timesheets/{id}/reopen", { params: { path: { id } }, body: { note } })),
    onSuccess: refresh,
  });
}

export function useReverseTimesheetApproval() {
  const refresh = useRefresh();
  return useMutation({
    mutationFn: ({ id, note }: { id: string; note: string }) => unwrap(api.POST("/timesheets/{id}/reverse-approval", { params: { path: { id } }, body: { note } })),
    onSuccess: refresh,
  });
}

export function useApproveTimesheet() {
  const refresh = useRefresh();
  return useMutation({
    mutationFn: ({ id, ...body }: { id: string; approverName: string; approvedOn: string; note: string }) =>
      unwrap(api.POST("/timesheets/{id}/client-approval", { params: { path: { id } }, body: { ...body, note: body.note || null } })),
    onSuccess: refresh,
  });
}

/** Adds an evidence file (`POST /timesheets/:id/evidence`, multipart). */
export function useUploadTimesheetEvidence(id: string) {
  const refresh = useRefresh();
  return useMutation({
    mutationFn: (file: File) =>
      unwrap(
        api.POST("/timesheets/{id}/evidence", {
          params: { path: { id } },
          // The generated type says `string` (binary); the real body is the file, sent as multipart.
          body: { file: "" },
          bodySerializer: () => {
            const form = new FormData();
            form.append("file", file);
            return form;
          },
        }),
      ),
    onSettled: refresh,
  });
}

/** An evidence file as a blob (`GET /timesheets/:id/evidence/:evidenceId`), for a download link. */
export function useDownloadTimesheetEvidence() {
  return useMutation({
    mutationFn: ({ id, evidenceId }: { id: string; evidenceId: string }) =>
      unwrap(api.GET("/timesheets/{id}/evidence/{evidenceId}", { params: { path: { id, evidenceId } }, parseAs: "blob" })),
  });
}
