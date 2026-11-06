import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api/client";
import { unwrap } from "@/lib/api/errors";
import type { components, operations } from "@/lib/api/schema";
import { saveBlob } from "@/lib/save-blob";
import { payslipFileName } from "./format";

export type Payslip = components["schemas"]["PayslipResponse"];
export type PayrollRun = components["schemas"]["PayrollRunResponse"];
export type PayrollCost = components["schemas"]["PayrollCostReportResponse"];
export type PayslipListParams = NonNullable<operations["PayrollController_list"]["parameters"]["query"]>;

/** Every key of this module starts with the slug, so one invalidation refreshes the list. */
const PAYROLL = "payroll";

/** One page of payslips (`GET /payslips`) with the gross total of every match. */
export function usePayslips(params: PayslipListParams) {
  return useQuery({
    queryKey: [PAYROLL, "list", params],
    queryFn: () => unwrap(api.GET("/payslips", { params: { query: params } })),
    placeholderData: keepPreviousData,
  });
}

/** What a month's payslips cost the agency (`GET /payslips/cost-report`, T-754): gross + earnings + employer contributions. */
export function usePayrollCost(month: string) {
  return useQuery({
    queryKey: [PAYROLL, "cost", month],
    queryFn: () => unwrap(api.GET("/payslips/cost-report", { params: { query: { month } } })),
    placeholderData: keepPreviousData,
  });
}

/** What to run payroll for: a month (everyone paid monthly) or a week's Monday (everyone paid weekly, T-506). */
export type PayrollPeriod = { month: string; week?: undefined } | { week: string; month?: undefined };

/** Writes a month's payslips for everyone paid monthly, or a week's for everyone paid weekly (`POST /payslips/run`). Safe to repeat. */
export function useRunPayroll() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (period: PayrollPeriod) => unwrap(api.POST("/payslips/run", { body: period })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [PAYROLL] }),
  });
}

/**
 * Voids a wrong payslip (`POST /payslips/{id}/void`, T-507): it is hidden, and the next run for the
 * month writes it again from the salary at that time.
 */
export function useVoidPayslip() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, reason }: { id: string; reason: string }) =>
      unwrap(api.POST("/payslips/{id}/void", { params: { path: { id } }, body: { reason } })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [PAYROLL] }),
  });
}

/** Fetches the month's employer PF and ESIC per person as a CSV (`GET /payslips/cost-report/statutory-export`, T-1102) and hands it to the browser. */
export function useDownloadStatutoryReturn() {
  return useMutation({
    mutationFn: async (month: string) => {
      const blob = await unwrap(
        api.GET("/payslips/cost-report/statutory-export", { params: { query: { month } }, parseAs: "blob" }),
      );
      saveBlob(blob, `statutory-returns-${month}.csv`);
    },
  });
}

/** Fetches the payslip PDF through the API client and hands it to the browser as a download. */
export function useDownloadPayslip() {
  return useMutation({
    mutationFn: async (payslip: Payslip) => {
      const blob = await unwrap(api.GET("/payslips/{id}/pdf", { params: { path: { id: payslip.id } }, parseAs: "blob" }));
      saveBlob(blob, payslipFileName(payslip.code, payslip.weekStart ?? payslip.month));
    },
  });
}
