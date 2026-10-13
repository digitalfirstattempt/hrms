import { keepPreviousData, useMutation, useQuery } from "@tanstack/react-query";
import type { ReportKind } from "@fa/shared";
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
