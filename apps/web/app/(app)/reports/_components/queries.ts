import { keepPreviousData, useMutation, useQuery } from "@tanstack/react-query";
import { RECRUITER_COMPARE_MIN, type BuilderDataset, type ReportKind } from "@fa/shared";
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

export type Dropouts = components["schemas"]["DropoutsResponse"];

/** No-shows, dropout reasons and leakage over a window (`GET /reports/dropouts`). */
export function useDropouts(params: { from?: string; to?: string }) {
  return useQuery({
    queryKey: ["reports", "dropouts", params],
    queryFn: () => unwrap(api.GET("/reports/dropouts", { params: { query: params } })),
    placeholderData: keepPreviousData,
  });
}
