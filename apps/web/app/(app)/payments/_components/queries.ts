import { keepPreviousData, useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { MAX_PAGE_SIZE } from "@fa/shared";
import { PICKER_PAGE_SIZE, nextPickerPage } from "@/components/patterns/option-picker";
import { api } from "@/lib/api/client";
import { unwrap } from "@/lib/api/errors";
import type { components, operations } from "@/lib/api/schema";

export type Payment = components["schemas"]["PaymentResponse"];
export type RecordPaymentBody = components["schemas"]["RecordPaymentDto"];
export type PaymentListParams = NonNullable<operations["PaymentsController_list"]["parameters"]["query"]>;
export type Receipt = components["schemas"]["ReceiptResponse"];
export type CreateReceiptBody = components["schemas"]["CreateReceiptDto"];
export type AllocationItem = components["schemas"]["AllocationItemDto"];
export type ReceiptListParams = NonNullable<operations["ReceiptsController_list"]["parameters"]["query"]>;
export type OwingInvoice = components["schemas"]["InvoiceSummary"];
export type OwingParams = NonNullable<operations["InvoicesController_list"]["parameters"]["query"]>;
export type VendorPayout = components["schemas"]["VendorPayoutResponse"];
export type PayoutForecastParams = NonNullable<operations["VendorPayoutsController_forecast"]["parameters"]["query"]>;
export type VendorPayoutParams = NonNullable<operations["VendorPayoutsController_list"]["parameters"]["query"]>;
export type PaymentOverview = components["schemas"]["PaymentOverviewResponse"];
export type MarkPayoutPaidBody = components["schemas"]["MarkPayoutPaidDto"];
export type VendorPayoutLedger = components["schemas"]["VendorPayoutLedgerResponse"];
export type VendorPayoutPayment = components["schemas"]["VendorPayoutPaymentResponse"];
export type RecordLiabilityBody = components["schemas"]["RecordLiabilityDto"];
export type PayoutLiability = components["schemas"]["VendorPayoutLiabilityResponse"];
export type AdjustPayoutBody = components["schemas"]["AdjustPayoutDto"];

const PAYMENTS = "payments";
/** The invoices module's key prefix: a payment changes an invoice's outstanding amount, so both refresh. */
const INVOICES = "invoices";
/** The vendors module's key prefix: a vendor payout changes what the vendor is owed there, so both refresh. */
const VENDORS = "vendors";

/** What is pending, split into client outstanding and vendor payouts due (`GET /payments/overview`, T-778). */
export function usePaymentOverview() {
  return useQuery({
    queryKey: [PAYMENTS, "overview"],
    queryFn: () => unwrap(api.GET("/payments/overview")),
  });
}

/** One page of payments (`GET /payments`) with the cash and TDS totals of every match. */
export function usePayments(params: PaymentListParams, enabled = true) {
  return useQuery({
    queryKey: [PAYMENTS, "list", params],
    queryFn: () => unwrap(api.GET("/payments", { params: { query: params } })),
    placeholderData: keepPreviousData,
    enabled,
  });
}

/** One page of receipts (`GET /receipts`, T-859) with the cash received and still unallocated over every match. */
export function useReceipts(params: ReceiptListParams, enabled = true) {
  return useQuery({
    queryKey: [PAYMENTS, "receipts", params],
    queryFn: () => unwrap(api.GET("/receipts", { params: { query: params } })),
    placeholderData: keepPreviousData,
    enabled,
  });
}

/**
 * Clients matching `q` in the caller's scope (`GET /clients`, any status) for "Record receipt", a small page at a time with
 * the next page on scroll (T-2444a).
 */
export function useReceiptClients(q: string) {
  return useInfiniteQuery({
    queryKey: [PAYMENTS, "receipt-clients", q],
    queryFn: ({ pageParam }) => unwrap(api.GET("/clients", { params: { query: { q: q || undefined, page: pageParam, pageSize: PICKER_PAGE_SIZE } } })),
    initialPageParam: 1,
    getNextPageParam: nextPickerPage,
    placeholderData: keepPreviousData,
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

/** A client's invoices that still owe money, oldest first, for allocating a receipt (`GET /invoices?clientId=&outstanding=true`). */
export function useClientOwingInvoices(clientId: string | null) {
  return useQuery({
    queryKey: [PAYMENTS, "client-owing", clientId],
    queryFn: () => unwrap(api.GET("/invoices", { params: { query: { clientId: clientId ?? "", outstanding: true, pageSize: MAX_PAGE_SIZE } } })),
    enabled: clientId !== null,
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

/** Records a receipt for a client, optionally allocated to invoices at once (`POST /receipts`, T-859). */
export function useCreateReceipt() {
  const refresh = useRefreshFinance();
  return useMutation({
    mutationFn: (body: CreateReceiptBody) => unwrap(api.POST("/receipts", { body })),
    onSuccess: refresh,
  });
}

/** Allocates part of a receipt's unallocated balance to invoices of its client (`POST /receipts/:id/allocate`). */
export function useAllocateReceipt() {
  const refresh = useRefreshFinance();
  return useMutation({
    mutationFn: ({ id, allocations }: { id: string; allocations: AllocationItem[] }) =>
      unwrap(api.POST("/receipts/{id}/allocate", { params: { path: { id } }, body: { allocations } })),
    onSuccess: refresh,
  });
}

/** Voids a receipt with no live allocation (`POST /receipts/:id/void`). */
export function useVoidReceipt() {
  const refresh = useRefreshFinance();
  return useMutation({
    mutationFn: ({ id, reason }: { id: string; reason: string }) =>
      unwrap(api.POST("/receipts/{id}/void", { params: { path: { id } }, body: { reason } })),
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

/** One page of vendor payouts (`GET /vendor-payouts`, T-514) with what is owed and paid over every match. */
export function useVendorPayoutList(params: VendorPayoutParams) {
  return useQuery({
    queryKey: [PAYMENTS, "vendor-payouts", params],
    queryFn: () => unwrap(api.GET("/vendor-payouts", { params: { query: params } })),
    placeholderData: keepPreviousData,
  });
}

/** One page of the vendor payout forecast (`GET /vendor-payouts/forecast`, T-891): estimates, never payable. */
export function usePayoutForecast(params: PayoutForecastParams) {
  return useQuery({
    queryKey: [PAYMENTS, "payout-forecast", params],
    queryFn: () => unwrap(api.GET("/vendor-payouts/forecast", { params: { query: params } })),
    placeholderData: keepPreviousData,
  });
}

function useRefreshPayouts() {
  const queryClient = useQueryClient();
  return () => Promise.all([queryClient.invalidateQueries({ queryKey: [PAYMENTS] }), queryClient.invalidateQueries({ queryKey: [VENDORS] })]);
}

/** Records the payment of a vendor payout (`POST /vendor-payouts/:id/pay`): it is no longer owed to the vendor. */
export function useMarkPayoutPaid() {
  const refresh = useRefreshPayouts();
  return useMutation({
    mutationFn: ({ id, body }: { id: string; body: MarkPayoutPaidBody }) => unwrap(api.POST("/vendor-payouts/{id}/pay", { params: { path: { id } }, body })),
    onSuccess: refresh,
  });
}

/** Reverses one payment of a vendor payout (`POST /vendor-payouts/:id/reverse`, the latest unless `paymentId`): it is owed again, or cancelled if the candidate left. */
export function useReversePayout() {
  const refresh = useRefreshPayouts();
  return useMutation({
    mutationFn: ({ id, reason, paymentId }: { id: string; reason: string; paymentId?: string }) =>
      unwrap(api.POST("/vendor-payouts/{id}/reverse", { params: { path: { id } }, body: { reason, paymentId } })),
    onSuccess: refresh,
  });
}

/** The payments and adjustments of one payout (`GET /vendor-payouts/:id/ledger`, T-852); `id` null waits. */
export function usePayoutLedger(id: string | null) {
  return useQuery({
    queryKey: [PAYMENTS, "payout-ledger", id],
    queryFn: () => unwrap(api.GET("/vendor-payouts/{id}/ledger", { params: { path: { id: id as string } } })),
    enabled: id !== null,
  });
}

/** Adds a signed adjustment to a due payout (`POST /vendor-payouts/:id/adjust`, T-852). */
export function useAdjustPayout() {
  const refresh = useRefreshPayouts();
  return useMutation({
    mutationFn: ({ id, body }: { id: string; body: AdjustPayoutBody }) => unwrap(api.POST("/vendor-payouts/{id}/adjust", { params: { path: { id } }, body })),
    onSuccess: refresh,
  });
}

/** An approval step on a vendor payout (T-850, F-117): approve and release take no body, hold and revoke a reason. */
export type PayoutApprovalStep = "approve" | "release" | "hold" | "revoke-approval" | "override-approve";

export function useApprovePayoutStep() {
  const refresh = useRefreshPayouts();
  return useMutation({
    mutationFn: ({ id, step, reason }: { id: string; step: PayoutApprovalStep; reason?: string }) => {
      const params = { params: { path: { id } } };
      switch (step) {
        case "approve":
          return unwrap(api.POST("/vendor-payouts/{id}/approve", { ...params, body: {} }));
        case "override-approve":
          return unwrap(api.POST("/vendor-payouts/{id}/approve", { ...params, body: { overrideReason: reason ?? "" } }));
        case "release":
          return unwrap(api.POST("/vendor-payouts/{id}/release", params));
        case "hold":
          return unwrap(api.POST("/vendor-payouts/{id}/hold", { ...params, body: { reason: reason ?? "" } }));
        case "revoke-approval":
          return unwrap(api.POST("/vendor-payouts/{id}/revoke-approval", { ...params, body: { reason: reason ?? "" } }));
      }
    },
    onSuccess: refresh,
  });
}

/** Cancels a due vendor payout by hand (`POST /vendor-payouts/:id/cancel`, T-765): it is no longer owed to the vendor. */
export function useCancelPayout() {
  const refresh = useRefreshPayouts();
  return useMutation({
    mutationFn: ({ id, reason }: { id: string; reason: string }) =>
      unwrap(api.POST("/vendor-payouts/{id}/cancel", { params: { path: { id } }, body: { reason } })),
    onSuccess: refresh,
  });
}

/** Records a replacement liability on a payout (`POST /vendor-payouts/:id/liabilities`, T-851): the API works the amount out. */
export function useRecordLiability() {
  const refresh = useRefreshPayouts();
  return useMutation({
    mutationFn: ({ id, body }: { id: string; body: RecordLiabilityBody }) => unwrap(api.POST("/vendor-payouts/{id}/liabilities", { params: { path: { id } }, body })),
    // Not awaited: the refetch removes the sheet's "Record a liability" form (one live liability per payout), and a callback
    // passed to `mutate` never runs once its component is gone, so waiting here would swallow the form's success toast.
    onSuccess: () => {
      void refresh();
    },
  });
}

/** Nets an open claw-back into another due payout of the same vendor (T-1080, D-932). */
export function useNetClawback() {
  const refresh = useRefreshPayouts();
  return useMutation({
    mutationFn: ({ id, payoutId, note }: { id: string; payoutId: string; note?: string }) => unwrap(api.POST("/vendor-payouts/liabilities/{id}/net", { params: { path: { id } }, body: { payoutId, note: note ?? null } })),
    onSuccess: refresh,
  });
}

/** Approve, reject (note required) or mark the claw-back recovered on a liability (T-851). */
export type LiabilityStep = "approve" | "reject" | "recover";

export function useLiabilityStep() {
  const refresh = useRefreshPayouts();
  return useMutation({
    mutationFn: ({ id, step, note }: { id: string; step: LiabilityStep; note?: string }) => {
      const params = { params: { path: { id } } };
      switch (step) {
        case "approve":
          return unwrap(api.POST("/vendor-payouts/liabilities/{id}/approve", { ...params, body: { note: note ?? null } }));
        case "reject":
          return unwrap(api.POST("/vendor-payouts/liabilities/{id}/reject", { ...params, body: { note: note ?? "" } }));
        case "recover":
          return unwrap(api.POST("/vendor-payouts/liabilities/{id}/recover", { ...params, body: { note: note ?? null } }));
      }
    },
    onSuccess: refresh,
  });
}
