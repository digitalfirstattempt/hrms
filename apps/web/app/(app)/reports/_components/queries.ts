import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { RECRUITER_COMPARE_MIN, SAVED_BUILDER_REPORTS_MAX, SAVED_FILTERS_PER_REPORT_MAX, type BuilderDataset, type ReportKind, type SavedFilterTab } from "@fa/shared";
import { api } from "@/lib/api/client";
import { unwrap } from "@/lib/api/errors";
import type { components, operations } from "@/lib/api/schema";

export type Report = components["schemas"]["ReportResponse"];
export type ReportColumn = components["schemas"]["ReportColumn"];
export type ReportParams = NonNullable<operations["ReportsController_list"]["parameters"]["query"]>;
export type ReportExportParams = NonNullable<operations["ReportsController_export"]["parameters"]["query"]>;

/** One page of a report (`GET /reports/:kind`): rows, and totals over every row the filters match. */
export function useReport(kind: ReportKind | null, params: ReportParams) {
  return useQuery({
    queryKey: ["reports", kind, params],
    queryFn: () => unwrap(api.GET("/reports/{kind}", { params: { path: { kind: kind! }, query: params } })),
    placeholderData: keepPreviousData,
    enabled: kind !== null,
  });
}

/** The CSV of the report as filtered (`GET /reports/:kind/export`): every row, not just the page on screen. */
export function useExportReport() {
  return useMutation({
    mutationFn: ({ kind, params }: { kind: ReportKind; params: ReportExportParams }) =>
      unwrap(api.GET("/reports/{kind}/export", { params: { path: { kind }, query: params }, parseAs: "blob" })),
  });
}

export type RecruiterComparison = components["schemas"]["RecruiterComparisonResponse"];
export type ComparableRecruiter = components["schemas"]["CompareRecruiterOption"];

/** The chosen recruiters side by side for a month (`GET /reports/compare`); waits for at least two, the API's minimum. */
export function useRecruiterComparison(userIds: string[], month: string) {
  return useQuery({
    queryKey: ["reports", "compare", userIds, month],
    queryFn: () => unwrap(api.GET("/reports/compare", { params: { query: { userIds, month } } })),
    enabled: userIds.length >= RECRUITER_COMPARE_MIN,
    placeholderData: keepPreviousData,
  });
}

/** One page of the recruiters the caller may compare, by name (`GET /reports/compare/people`). */
export function useComparableRecruiters(params: { q?: string; page: number; pageSize: number }) {
  return useQuery({
    queryKey: ["reports", "compare", "people", params],
    queryFn: () => unwrap(api.GET("/reports/compare/people", { params: { query: params } })),
    placeholderData: keepPreviousData,
  });
}

export type Builder = components["schemas"]["BuilderResponse"];
export type BuilderParams = NonNullable<operations["ReportBuilderController_preview"]["parameters"]["query"]>;
export type BuilderDownloadParams = NonNullable<operations["ReportBuilderController_export"]["parameters"]["query"]>;

/** One page of the custom report (`GET /report-builder/:dataset`): the chosen columns, and the total the download will hold. */
export function useBuilder(dataset: BuilderDataset, params: BuilderParams) {
  return useQuery({
    queryKey: ["reports", "builder", dataset, params],
    queryFn: () => unwrap(api.GET("/report-builder/{dataset}", { params: { path: { dataset }, query: params } })),
    placeholderData: keepPreviousData,
  });
}

/** The custom report as an Excel or PDF file (`GET /report-builder/:dataset/export`): every matching row, not the page on screen. */
export function useBuilderDownload() {
  return useMutation({
    mutationFn: ({ dataset, params }: { dataset: BuilderDataset; params: BuilderDownloadParams }) =>
      unwrap(api.GET("/report-builder/{dataset}/export", { params: { path: { dataset }, query: params }, parseAs: "blob" })),
  });
}

export type RecruiterWorkload = components["schemas"]["RecruiterWorkloadResponse"];

/** One page of recruiter workload, by name, with totals over every match (`GET /reports/workload`). */
export function useRecruiterWorkload(params: { q?: string; page: number; pageSize: number }) {
  return useQuery({
    queryKey: ["reports", "workload", params],
    queryFn: () => unwrap(api.GET("/reports/workload", { params: { query: params } })),
    placeholderData: keepPreviousData,
  });
}

/**
 * Sets or clears one person's own capacity (`PUT /reports/workload/:userId/capacity`, Owner and Manager, T-2070). Null puts them
 * back on the agency's. Refreshes the workload and the requirement assign picker's load.
 */
export function useSetJobCapacity() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ userId, capacity }: { userId: string; capacity: number | null }) =>
      unwrap(api.PUT("/reports/workload/{userId}/capacity", { params: { path: { userId } }, body: { capacity } })),
    onSuccess: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: ["reports", "workload"] }),
        queryClient.invalidateQueries({ queryKey: ["requirements", "assignee-load"] }),
      ]),
  });
}

export type SavedFilter = components["schemas"]["SavedReportFilterResponse"];
export type SaveFilterBody = components["schemas"]["CreateSavedReportFilterDto"];

const SAVED_FILTERS = ["reports", "saved-filters"] as const;

/** Where a saved set opens: a standard report, or the dropouts, workload or compare tab (T-1923). */
export type SavedTarget = { kind: ReportKind; tab?: undefined } | { tab: SavedFilterTab; kind?: undefined };

/** The signed-in person's own saved filter sets for one report or tab (`GET /report-filters`, T-1909, T-1923); at most `SAVED_FILTERS_PER_REPORT_MAX`, so one page. */
export function useSavedFilters(target: SavedTarget) {
  return useQuery({
    queryKey: [...SAVED_FILTERS, target.tab ?? target.kind],
    queryFn: () => unwrap(api.GET("/report-filters", { params: { query: { ...target, page: 1, pageSize: SAVED_FILTERS_PER_REPORT_MAX } } })),
  });
}

/** Saves the filters now on screen under a name (`POST /report-filters`). */
export function useSaveFilter() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: SaveFilterBody) => unwrap(api.POST("/report-filters", { body })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: SAVED_FILTERS }),
  });
}

/** Removes one saved filter set from the list (`DELETE /report-filters/:id`). */
export function useDeleteSavedFilter() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => unwrap(api.DELETE("/report-filters/{id}", { params: { path: { id } } })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: SAVED_FILTERS }),
  });
}

export type SavedBuilderReport = components["schemas"]["SavedBuilderReportResponse"];
export type SaveBuilderReportBody = components["schemas"]["CreateSavedBuilderReportDto"];

const SAVED_BUILDER = ["reports", "saved-builder"] as const;

/** The signed-in person's own saved builder reports (`GET /saved-builder-reports`, T-2300); at most `SAVED_BUILDER_REPORTS_MAX`, so one page. */
export function useSavedBuilderReports() {
  return useQuery({
    queryKey: [...SAVED_BUILDER, "list"],
    queryFn: () => unwrap(api.GET("/saved-builder-reports", { params: { query: { page: 1, pageSize: SAVED_BUILDER_REPORTS_MAX } } })),
  });
}

/** Saves the report on screen under a name (`POST /saved-builder-reports`). */
export function useSaveBuilderReport() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: SaveBuilderReportBody) => unwrap(api.POST("/saved-builder-reports", { body })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: SAVED_BUILDER }),
  });
}

/** Removes one saved builder report from the list (`DELETE /saved-builder-reports/:id`); a schedule of it then stops sending. */
export function useDeleteSavedBuilderReport() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => unwrap(api.DELETE("/saved-builder-reports/{id}", { params: { path: { id } } })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: SAVED_BUILDER }),
  });
}

export type Dropouts = components["schemas"]["DropoutsResponse"];

/** No-shows, dropout reasons and leakage over a window (`GET /reports/dropouts`). */
export function useDropouts(params: { from?: string; to?: string }) {
  return useQuery({
    queryKey: ["reports", "dropouts", params],
    queryFn: () => unwrap(api.GET("/reports/dropouts", { params: { query: params } })),
    placeholderData: keepPreviousData,
  });
}
