import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { CostSheetExportFormat } from "@fa/shared";
import { api } from "@/lib/api/client";
import { unwrap } from "@/lib/api/errors";
import type { components, operations } from "@/lib/api/schema";
import { saveBlob } from "@/lib/save-blob";

export type CostSheetRow = components["schemas"]["CostSheetRow"];
export type CostSheetPage = components["schemas"]["CostSheetPage"];
export type CostSheetFigures = components["schemas"]["CostSheetFigures"];
export type CostSheetParams = NonNullable<operations["CostSheetController_list"]["parameters"]["query"]>;

/** One page of client and site rows with the totals (`GET /payroll-cost-sheet`). The previous page stays while the next loads. */
export function useCostSheet(params: CostSheetParams) {
  return useQuery({
    queryKey: ["cost-sheet", params],
    queryFn: () => unwrap(api.GET("/payroll-cost-sheet", { params: { query: params } })),
    placeholderData: keepPreviousData,
  });
}

export type CostSheetExportParams = Omit<CostSheetParams, "page" | "pageSize">;

const EXPORT_EXTENSION: Record<CostSheetExportFormat, string> = { CSV: "csv", XLSX: "xlsx" };

/** Downloads the month's cost sheet (`GET /payroll-cost-sheet/export`) for the search on screen: every client-site row and the totals, the same as the table (T-983). */
export function useDownloadCostSheet() {
  return useMutation({
    mutationFn: async ({ format, ...query }: CostSheetExportParams & { format: CostSheetExportFormat }) => {
      const blob = await unwrap(api.GET("/payroll-cost-sheet/export", { params: { query: { ...query, format } }, parseAs: "blob" }));
      saveBlob(blob, `payroll-cost-sheet-${query.month}.${EXPORT_EXTENSION[format]}`);
    },
  });
}

export type ProfitabilityRow = components["schemas"]["PayrollProfitabilityRow"];
export type ProfitabilityFigures = components["schemas"]["PayrollProfitabilityFigures"];
export type ProfitabilityParams = NonNullable<operations["PayrollProfitabilityController_list"]["parameters"]["query"]>;

/** One page of client rows with the totals (`GET /payroll-profitability`). The previous page stays while the next loads. */
export function usePayrollProfitability(params: ProfitabilityParams) {
  return useQuery({
    queryKey: ["payroll-profitability", params],
    queryFn: () => unwrap(api.GET("/payroll-profitability", { params: { query: params } })),
    placeholderData: keepPreviousData,
  });
}

export type ProfitabilityExportParams = Omit<ProfitabilityParams, "page" | "pageSize">;

/** Downloads the month's profitability (`GET /payroll-profitability/export`) for the search and grouping on screen: every row and the same totals as the table (T-1034, D-22508b). */
export function useDownloadPayrollProfitability() {
  return useMutation({
    mutationFn: async ({ format, ...query }: ProfitabilityExportParams & { format: CostSheetExportFormat }) => {
      const blob = await unwrap(api.GET("/payroll-profitability/export", { params: { query: { ...query, format } }, parseAs: "blob" }));
      saveBlob(blob, `payroll-profitability-${query.bySite ? "by-site-" : ""}${query.month}.${EXPORT_EXTENSION[format]}`);
    },
  });
}

export type FundingRow = components["schemas"]["PayrollFundingRow"];
export type FundingFigures = components["schemas"]["PayrollFundingFigures"];
export type FundingParams = NonNullable<operations["PayrollFundingController_list"]["parameters"]["query"]>;

/** One page of client rows with the totals (`GET /payroll-funding`). The previous page stays while the next loads. */
export function usePayrollFunding(params: FundingParams) {
  return useQuery({
    queryKey: ["payroll-funding", params],
    queryFn: () => unwrap(api.GET("/payroll-funding", { params: { query: params } })),
    placeholderData: keepPreviousData,
  });
}

export type FundingExportParams = Omit<FundingParams, "page" | "pageSize">;

/** Downloads the month's funding (`GET /payroll-funding/export`) for the search and shortage filter on screen: every client row and the same totals as the table (T-1160). */
export function useDownloadPayrollFunding() {
  return useMutation({
    mutationFn: async (query: FundingExportParams) => {
      const blob = await unwrap(api.GET("/payroll-funding/export", { params: { query }, parseAs: "blob" }));
      saveBlob(blob, `payroll-funding-${query.month}.csv`);
    },
  });
}

export type FundingPromise = components["schemas"]["FundingPromiseResponse"];
export type FundingPromiseBody = components["schemas"]["CreateFundingPromiseDto"];

/** One page of a client's promises for a month (`GET /payroll-funding/promises`). */
export function useFundingPromises(clientId: string, month: string, page: number, enabled: boolean) {
  return useQuery({
    queryKey: ["payroll-funding", "promises", clientId, month, page],
    queryFn: () => unwrap(api.GET("/payroll-funding/promises", { params: { query: { clientId, month, page, pageSize: 10 } } })),
    enabled,
    placeholderData: keepPreviousData,
  });
}

/** A promise changes the report's expected and still-short figures, so every `payroll-funding` query refreshes. */
export function useRecordFundingPromise() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (body: FundingPromiseBody) => unwrap(api.POST("/payroll-funding/promises", { body })),
    onSettled: () => client.invalidateQueries({ queryKey: ["payroll-funding"] }),
  });
}

export function useCancelFundingPromise() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => unwrap(api.POST("/payroll-funding/promises/{id}/cancel", { params: { path: { id } } })),
    onSettled: () => client.invalidateQueries({ queryKey: ["payroll-funding"] }),
  });
}
