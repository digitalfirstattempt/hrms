import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api/client";
import { unwrap } from "@/lib/api/errors";
import type { components, operations } from "@/lib/api/schema";

export type Payment = components["schemas"]["PaymentResponse"];
export type RecordPaymentBody = components["schemas"]["RecordPaymentDto"];
export type PaymentListParams = NonNullable<operations["PaymentsController_list"]["parameters"]["query"]>;
export type OwingInvoice = components["schemas"]["InvoiceSummary"];
export type OwingParams = NonNullable<operations["InvoicesController_list"]["parameters"]["query"]>;

const PAYMENTS = "payments";
/** The invoices module's key prefix: a payment changes an invoice's outstanding amount, so both refresh. */
const INVOICES = "invoices";

/** One page of payments (`GET /payments`) with the cash and TDS totals of every match. */
export function usePayments(params: PaymentListParams, enabled = true) {
  return useQuery({
    queryKey: [PAYMENTS, "list", params],
    queryFn: () => unwrap(api.GET("/payments", { params: { query: params } })),
    placeholderData: keepPreviousData,
    enabled,
  });
}

/** Issued invoices that still owe money (`GET /invoices?outstanding=true`), with the outstanding total of every match. */
export function useOwingInvoices(params: OwingParams, enabled = true) {
  return useQuery({
    queryKey: [PAYMENTS, "owing", params],
    queryFn: () => unwrap(api.GET("/invoices", { params: { query: { ...params, outstanding: true } } })),
    placeholderData: keepPreviousData,
    enabled,
  });
}

/** One invoice (`GET /invoices/:id`), to pre-fill the record form from `?record=`. */
export function usePayableInvoice(id: string | null) {
  return useQuery({
    queryKey: [PAYMENTS, "invoice", id],
    queryFn: () => unwrap(api.GET("/invoices/{id}", { params: { path: { id: id ?? "" } } })),
    enabled: id !== null,
  });
}

function useRefreshFinance() {
  const queryClient = useQueryClient();
  return () => Promise.all([queryClient.invalidateQueries({ queryKey: [PAYMENTS] }), queryClient.invalidateQueries({ queryKey: [INVOICES] })]);
}

export function useRecordPayment() {
  const refresh = useRefreshFinance();
  return useMutation({
    mutationFn: (body: RecordPaymentBody) => unwrap(api.POST("/payments", { body })),
    onSuccess: refresh,
  });
}

/** Reverses a payment (`POST /payments/:id/reverse`): it no longer counts and the invoice owes it again. */
export function useReversePayment() {
  const refresh = useRefreshFinance();
  return useMutation({
    mutationFn: ({ id, reason }: { id: string; reason: string }) =>
      unwrap(api.POST("/payments/{id}/reverse", { params: { path: { id } }, body: { reason } })),
    onSuccess: refresh,
  });
}
