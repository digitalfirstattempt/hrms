import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api/client";
import { unwrap } from "@/lib/api/errors";
import type { components } from "@/lib/api/schema";
import { saveBlob } from "@/lib/save-blob";

type PlatformInvoice = components["schemas"]["PlatformInvoiceResponse"];
export type RecordPaymentBody = components["schemas"]["RecordPlatformPaymentDto"];

/** Every key of this module starts with the slug, so one invalidation refreshes every tab. */
const KEY = "platform-billing";

type Params = { page: number; q?: string; agencyId?: string };

export function usePlatformAgencies(params: { page: number; q?: string }) {
  return useQuery({
    queryKey: [KEY, "agencies", params],
    queryFn: () => unwrap(api.GET("/platform/billing/agencies", { params: { query: params } })),
    placeholderData: keepPreviousData,
  });
}

export function usePlatformInvoices(params: Params) {
  return useQuery({
    queryKey: [KEY, "invoices", params],
    queryFn: () => unwrap(api.GET("/platform/billing/invoices", { params: { query: params } })),
    placeholderData: keepPreviousData,
  });
}

export function usePlatformPayments(params: Omit<Params, "q">) {
  return useQuery({
    queryKey: [KEY, "payments", params],
    queryFn: () => unwrap(api.GET("/platform/billing/payments", { params: { query: params } })),
    placeholderData: keepPreviousData,
  });
}

export function usePlatformTransactions(params: Omit<Params, "q">) {
  return useQuery({
    queryKey: [KEY, "transactions", params],
    queryFn: () => unwrap(api.GET("/platform/billing/transactions", { params: { query: params } })),
    placeholderData: keepPreviousData,
  });
}

function useRefresh() {
  const queryClient = useQueryClient();
  return () => queryClient.invalidateQueries({ queryKey: [KEY] });
}

/** Bills the agency's current subscription period; idempotent, `created` says whether this call made the invoice. */
export function useIssuePlatformInvoice() {
  const refresh = useRefresh();
  return useMutation({
    mutationFn: (agencyId: string) => unwrap(api.POST("/platform/billing/invoices", { body: { agencyId } })),
    onSuccess: refresh,
  });
}

export function useVoidPlatformInvoice() {
  const refresh = useRefresh();
  return useMutation({
    mutationFn: ({ id, reason }: { id: string; reason: string }) =>
      unwrap(api.POST("/platform/billing/invoices/{id}/void", { params: { path: { id } }, body: { reason } })),
    onSuccess: refresh,
  });
}

export function useRecordPlatformPayment() {
  const refresh = useRefresh();
  return useMutation({
    mutationFn: ({ id, body }: { id: string; body: RecordPaymentBody }) =>
      unwrap(api.POST("/platform/billing/invoices/{id}/payments", { params: { path: { id } }, body })),
    onSuccess: refresh,
  });
}

export function useReversePlatformPayment() {
  const refresh = useRefresh();
  return useMutation({
    mutationFn: ({ id, reason }: { id: string; reason: string }) =>
      unwrap(api.POST("/platform/billing/payments/{id}/reverse", { params: { path: { id } }, body: { reason } })),
    onSuccess: refresh,
  });
}

export type SellerProfileBody = components["schemas"]["UpdateSellerProfileDto"];

/** The platform's own seller details on subscription invoices (T-1584, D-816). */
export function useSellerProfile() {
  return useQuery({ queryKey: [KEY, "seller"], queryFn: () => unwrap(api.GET("/platform/billing/seller")) });
}

export function useUpdateSellerProfile() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: SellerProfileBody) => unwrap(api.PUT("/platform/billing/seller", { body })),
    onSuccess: (data) => queryClient.setQueryData([KEY, "seller"], data),
  });
}

export function useDownloadPlatformInvoice() {
  return useMutation({
    mutationFn: async (invoice: PlatformInvoice) => {
      const blob = await unwrap(api.GET("/platform/billing/invoices/{id}/pdf", { params: { path: { id: invoice.id } }, parseAs: "blob" }));
      saveBlob(blob, `platform-invoice-${invoice.number.replaceAll("/", "-")}.pdf`);
    },
  });
}

export type AccessSettingsBody = components["schemas"]["UpdateAccessSettingsDto"];

/** How long a lapsed agency keeps full, then read-only, access (T-1591, D-823). */
export function useAccessSettings() {
  return useQuery({ queryKey: [KEY, "access-settings"], queryFn: () => unwrap(api.GET("/platform/access-settings")) });
}

export function useUpdateAccessSettings() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: AccessSettingsBody) => unwrap(api.PUT("/platform/access-settings", { body })),
    onSuccess: (data) => queryClient.setQueryData([KEY, "access-settings"], data),
  });
}
