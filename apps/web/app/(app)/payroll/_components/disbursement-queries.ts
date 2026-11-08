import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { BankFileLayout } from "@fa/shared";
import { api } from "@/lib/api/client";
import { saveBlob } from "@/lib/save-blob";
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

/** Approves for payment: the whole month, or only the named payslips (`POST /payroll-disbursements/approve`); the API leaves out the ones the caller ran unless they may approve their own run. */
export function useApprovePayslips() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: { month: string } | { payslipIds: string[] }) => unwrap(api.POST("/payroll-disbursements/approve", { body })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [PAYROLL] }),
  });
}

/** Takes back approval for payment, with a reason, before any bank payment (`POST /payroll-disbursements/revoke-approval`, T-1022). */
export function useRevokePayslipApproval() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: { payslipIds: string[]; reason: string }) => unwrap(api.POST("/payroll-disbursements/revoke-approval", { body })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [PAYROLL] }),
  });
}

export type ReconciliationExportParams = Omit<ReconciliationParams, "page" | "pageSize">;

/** Downloads the month's reconciliation CSV (`GET /payroll-disbursements/reconciliation/export`) for the filters on screen: the same rows and totals as the table (T-1024). */
export function useDownloadReconciliation() {
  return useMutation({
    mutationFn: async (query: ReconciliationExportParams) => {
      const blob = await unwrap(api.GET("/payroll-disbursements/reconciliation/export", { params: { query }, parseAs: "blob" }));
      saveBlob(blob, `disbursement-reconciliation-${query.month}.csv`);
    },
  });
}

export type BankFilePreview = components["schemas"]["BankFilePreviewResponse"];
export type StatementImport = components["schemas"]["StatementImportResponse"];

/** What the month's bank file would hold; reveals no account number. Off until the dialog is open. */
export function useBankFilePreview(month: string, enabled: boolean) {
  return useQuery({
    queryKey: [PAYROLL, "bank-file-preview", month],
    queryFn: () => unwrap(api.GET("/payroll-disbursements/bank-file/preview", { params: { query: { month } } })),
    enabled,
    gcTime: 0,
  });
}

/** Downloads the bank bulk-transfer CSV (`GET /payroll-disbursements/bank-file`); the API logs each account number it reveals. */
export function useDownloadBankFile() {
  return useMutation({
    mutationFn: async ({ month, layout }: { month: string; layout: BankFileLayout }) => {
      const blob = await unwrap(api.GET("/payroll-disbursements/bank-file", { params: { query: { month, layout } }, parseAs: "blob" }));
      saveBlob(blob, layout === "GENERIC" ? `bank-file-${month}.csv` : `bank-file-${layout.toLowerCase()}-${month}.csv`);
    },
  });
}

/** Sends a bank statement (multipart `file`); a dry run writes nothing, the real import records the matched lines. */
export function useStatementImport(dryRun: boolean) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (file: File) => {
      const options = {
        // The generated type only knows the field exists; the real body is the form below.
        body: { file: "" },
        bodySerializer: () => {
          const form = new FormData();
          form.append("file", file);
          return form;
        },
      };
      return unwrap(dryRun ? api.POST("/payroll-disbursements/statement/preview", options) : api.POST("/payroll-disbursements/statement", options));
    },
    onSuccess: () => (dryRun ? undefined : queryClient.invalidateQueries({ queryKey: [PAYROLL] })),
  });
}
