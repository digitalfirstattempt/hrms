import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api/client";
import { unwrap } from "@/lib/api/errors";
import type { components } from "@/lib/api/schema";
import { saveBlob } from "@/lib/save-blob";

export type BillingDetails = components["schemas"]["BillingDetailsResponse"];
export type BillingDetailsBody = components["schemas"]["UpdateBillingDetailsDto"];
type PlatformInvoice = components["schemas"]["PlatformInvoiceResponse"];

/** Every key of this module starts with the slug. */
const KEY = "plan-billing";

export function useBillingSummary() {
  return useQuery({ queryKey: [KEY, "summary"], queryFn: () => unwrap(api.GET("/subscription-billing/summary")) });
}

export function useBillingDetails() {
  return useQuery({ queryKey: [KEY, "details"], queryFn: () => unwrap(api.GET("/subscription-billing/details")) });
}

export function useBillingInvoices(page: number) {
  return useQuery({
    queryKey: [KEY, "invoices", page],
    queryFn: () => unwrap(api.GET("/subscription-billing/invoices", { params: { query: { page } } })),
    placeholderData: keepPreviousData,
  });
}

export function useBillingPayments(page: number) {
  return useQuery({
    queryKey: [KEY, "payments", page],
    queryFn: () => unwrap(api.GET("/subscription-billing/payments", { params: { query: { page } } })),
    placeholderData: keepPreviousData,
  });
}

export function useBillingTransactions(page: number) {
  return useQuery({
    queryKey: [KEY, "transactions", page],
    queryFn: () => unwrap(api.GET("/subscription-billing/transactions", { params: { query: { page } } })),
    placeholderData: keepPreviousData,
  });
}

export function useUpdateBillingDetails() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: BillingDetailsBody) => unwrap(api.PUT("/subscription-billing/details", { body })),
    onSuccess: (data) => queryClient.setQueryData([KEY, "details"], data),
  });
}

export function useDownloadPlanInvoice() {
  return useMutation({
    mutationFn: async (invoice: PlatformInvoice) => {
      const blob = await unwrap(api.GET("/subscription-billing/invoices/{id}/pdf", { params: { path: { id: invoice.id } }, parseAs: "blob" }));
      saveBlob(blob, `platform-invoice-${invoice.number.replaceAll("/", "-")}.pdf`);
    },
  });
}
