import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api/client";
import { unwrap } from "@/lib/api/errors";
import type { components, operations } from "@/lib/api/schema";

export type ReconciliationRow = components["schemas"]["ReconciliationRow"];
export type Disbursement = components["schemas"]["DisbursementResponse"];
export type ReconciliationParams = NonNullable<operations["PayrollDisbursementsController_reconciliation"]["parameters"]["query"]>;
export type RecordDisbursementBody = components["schemas"]["RecordDisbursementDto"];
export type BatchDisbursementBody = components["schemas"]["BatchDisbursementDto"];

/** Shares the payroll slug, so a payslip void or run refreshes the reconciliation too. */
const PAYROLL = "payroll";

/** One page of a month's payslips with what the bank has paid (`GET /payroll-disbursements/reconciliation`) and the totals of every match. */
export function useReconciliation(params: ReconciliationParams) {
  return useQuery({
    queryKey: [PAYROLL, "reconciliation", params],
    queryFn: () => unwrap(api.GET("/payroll-disbursements/reconciliation", { params: { query: params } })),
    placeholderData: keepPreviousData,
  });
}

/** The recorded payments of one payslip, newest first; off until a payslip is chosen. */
export function useDisbursements(payslipId: string | null) {
  return useQuery({
    queryKey: [PAYROLL, "disbursements", payslipId],
    queryFn: () => unwrap(api.GET("/payroll-disbursements", { params: { query: { payslipId: payslipId!, pageSize: 100 } } })),
    enabled: payslipId !== null,
  });
}

export function useRecordDisbursement() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: RecordDisbursementBody) => unwrap(api.POST("/payroll-disbursements", { body })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [PAYROLL] }),
  });
}

export function useBatchDisbursement() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: BatchDisbursementBody) => unwrap(api.POST("/payroll-disbursements/batch", { body })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [PAYROLL] }),
  });
}

export function useReverseDisbursement() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, reason }: { id: string; reason: string }) =>
      unwrap(api.POST("/payroll-disbursements/{id}/reverse", { params: { path: { id } }, body: { reason } })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [PAYROLL] }),
  });
}

/** Approves the month's payslips for payment (`POST /payroll-disbursements/approve`); the API leaves out the ones the caller ran unless they are the Owner. */
export function useApprovePayslips() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (month: string) => unwrap(api.POST("/payroll-disbursements/approve", { body: { month } })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [PAYROLL] }),
  });
}
