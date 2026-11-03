import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api/client";
import { unwrap } from "@/lib/api/errors";
import type { components, operations } from "@/lib/api/schema";
import { saveBlob } from "@/lib/save-blob";

export type InvoiceSummary = components["schemas"]["InvoiceSummary"];
export type Invoice = components["schemas"]["InvoiceResponse"];
export type RaiseInvoiceBody = components["schemas"]["CreateInvoiceDto"];
export type BillableJoining = components["schemas"]["BillableJoiningResponse"];
export type BillingDue = components["schemas"]["BillingDueResponse"];
export type CompanySettings = components["schemas"]["CompanySettingsResponse"];
export type InvoiceEmail = components["schemas"]["InvoiceEmailResponse"];
export type InvoiceListParams = NonNullable<operations["InvoicesController_list"]["parameters"]["query"]>;
export type BillableParams = NonNullable<operations["InvoicesController_billable"]["parameters"]["query"]>;
export type ReceivablesAgingParams = NonNullable<operations["InvoicesController_receivablesAging"]["parameters"]["query"]>;
export type AccountingExportParams = NonNullable<operations["InvoicesController_accountingExport"]["parameters"]["query"]>;
export type BillingDueParams = NonNullable<operations["InvoicesController_billingDue"]["parameters"]["query"]>;

/** Every key of this module starts with the slug, so one invalidation refreshes the list, the open invoice and the billable list. */
const INVOICES = "invoices";

/** Payments shown in an invoice's sheet; the Payments page lists them all. */
export const PAYMENTS_SHOWN = 20;

/** Mail attempts shown in an invoice's sheet (latest first). */
export const EMAILS_SHOWN = 10;

/** One page of invoices (`GET /invoices`) with the invoiced and outstanding totals of every match. */
export function useInvoices(params: InvoiceListParams) {
  return useQuery({
    queryKey: [INVOICES, "list", params],
    queryFn: () => unwrap(api.GET("/invoices", { params: { query: params } })),
    placeholderData: keepPreviousData,
  });
}

/** One invoice with its lines (`GET /invoices/:id`). */
export function useInvoice(id: string) {
  return useQuery({
    queryKey: [INVOICES, "detail", id],
    queryFn: () => unwrap(api.GET("/invoices/{id}", { params: { path: { id } } })),
  });
}

/** An invoice's payments, reversed ones included (`GET /payments?invoiceId=&includeReversed=true`), latest first. */
export function useInvoicePayments(invoiceId: string) {
  return useQuery({
    queryKey: [INVOICES, "payments", invoiceId],
    queryFn: () => unwrap(api.GET("/payments", { params: { query: { invoiceId, includeReversed: true, page: 1, pageSize: PAYMENTS_SHOWN } } })),
  });
}

/** The invoice's mail history, latest first (`GET /invoices/:id/emails`; Owner and Accounts only, so pass `enabled`). */
export function useInvoiceEmails(invoiceId: string, enabled: boolean) {
  return useQuery({
    queryKey: [INVOICES, "emails", invoiceId],
    queryFn: () => unwrap(api.GET("/invoices/{id}/emails", { params: { path: { id: invoiceId }, query: { page: 1, pageSize: EMAILS_SHOWN } } })),
    enabled,
  });
}

/** Joined (or, per selection, selected) candidates ready to invoice (`GET /invoices/billable-joinings`). */
export function useBillableJoinings(params: BillableParams, enabled: boolean) {
  return useQuery({
    queryKey: [INVOICES, "billable", params],
    queryFn: () => unwrap(api.GET("/invoices/billable-joinings", { params: { query: params } })),
    placeholderData: keepPreviousData,
    enabled,
  });
}

/** Placements still to bill and when each matures (`GET /invoices/billing-due`, T-802). */
export function useBillingDue(params: BillingDueParams) {
  return useQuery({
    queryKey: [INVOICES, "billing-due", params],
    queryFn: () => unwrap(api.GET("/invoices/billing-due", { params: { query: params } })),
    placeholderData: keepPreviousData,
  });
}

/** Unpaid invoices by age, per client (`GET /invoices/receivables-aging`, T-860). */
export function useReceivablesAging(params: ReceivablesAgingParams) {
  return useQuery({
    queryKey: [INVOICES, "receivables-aging", params],
    queryFn: () => unwrap(api.GET("/invoices/receivables-aging", { params: { query: params } })),
    placeholderData: keepPreviousData,
  });
}

/** Fetches the invoice's tax-invoice PDF through the API client and hands it to the browser as a download. */
export function useDownloadInvoice() {
  return useMutation({
    mutationFn: async (invoice: Invoice) => {
      const blob = await unwrap(api.GET("/invoices/{id}/pdf", { params: { path: { id: invoice.id } }, parseAs: "blob" }));
      // The API names the file the same way: a slash can't be in a file name (D-097).
      saveBlob(blob, `invoice-${invoice.number.replaceAll("/", "-")}.pdf`);
    },
  });
}

export function useRaiseInvoice() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: RaiseInvoiceBody) => unwrap(api.POST("/invoices", { body })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [INVOICES] }),
  });
}

/** Voids an invoice (`POST /invoices/:id/void`): its joinings can be billed again. */
export function useVoidInvoice() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, reason }: { id: string; reason: string }) =>
      unwrap(api.POST("/invoices/{id}/void", { params: { path: { id } }, body: { reason } })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [INVOICES] }),
  });
}

/** Sets the billing days of one placement (`PATCH /joinings/:id/billing-days`, T-806); the due and billable lists follow it. */
export function useSetBillingDays() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ joiningId, billingDays, note }: { joiningId: string; billingDays: number; note?: string }) =>
      unwrap(api.PATCH("/joinings/{id}/billing-days", { params: { path: { id: joiningId } }, body: { billingDays, note } })),
    onSuccess: () => Promise.all([queryClient.invalidateQueries({ queryKey: [INVOICES] }), queryClient.invalidateQueries({ queryKey: ["joinings"] })]),
  });
}

/** First Attempt's own GSTIN, state and invoice details (`GET /company-settings`); only the Owner and Accounts may read it. */
export function useCompanySettings(enabled: boolean) {
  return useQuery({
    queryKey: [INVOICES, "company-settings"],
    queryFn: () => unwrap(api.GET("/company-settings")),
    enabled,
  });
}

/** GSTIN and state, plus the statutory values an invoice prints (T-518, D-098); a value left out stays, one sent empty is cleared. */
export type CompanySettingsInput = components["schemas"]["UpdateCompanySettingsDto"];

export function useSaveCompanySettings() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: CompanySettingsInput) => unwrap(api.PUT("/company-settings", { body })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [INVOICES, "company-settings"] }),
  });
}

/** The books' CSV for a range (`GET /invoices/accounting-export`, T-863): the file as a blob, saved by the caller. */
export function useAccountingExport() {
  return useMutation({
    mutationFn: (params: AccountingExportParams) => unwrap(api.GET("/invoices/accounting-export", { params: { query: params }, parseAs: "blob" })),
  });
}
