import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api/client";
import { unwrap } from "@/lib/api/errors";
import type { components, operations } from "@/lib/api/schema";

export type CostSheetRow = components["schemas"]["CostSheetRow"];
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
