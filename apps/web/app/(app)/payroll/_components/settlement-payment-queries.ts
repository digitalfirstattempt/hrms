import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api/client";
import { unwrap } from "@/lib/api/errors";
import { invalidatePayroll } from "@/lib/query-keys";
import type { components, operations } from "@/lib/api/schema";

export type SettlementPaymentRow = components["schemas"]["SettlementPaymentRow"];
export type SettlementPayment = components["schemas"]["SettlementPaymentResponse"];
export type SettlementPaymentParams = NonNullable<operations["SettlementPaymentsController_list"]["parameters"]["query"]>;
export type PaySettlementBody = components["schemas"]["PaySettlementDto"];

/** Shares the payroll slug, so paying one refreshes the whole Disbursement tab. */
const PAYROLL = "payroll";

/** One page of the month's approved final settlements with their bank payments (`GET /settlement-payments`, T-1092). */
export function useSettlementPayments(params: SettlementPaymentParams) {
  return useQuery({
    queryKey: [PAYROLL, "settlement-payments", params],
    queryFn: () => unwrap(api.GET("/settlement-payments", { params: { query: params } })),
    placeholderData: keepPreviousData,
  });
}

export function usePaySettlement() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: PaySettlementBody) => unwrap(api.POST("/settlement-payments", { body })),
    onSuccess: () => invalidatePayroll(queryClient),
  });
}

export function useReverseSettlementPayment() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, reason }: { id: string; reason: string }) =>
      unwrap(api.POST("/settlement-payments/{id}/reverse", { params: { path: { id } }, body: { reason } })),
    onSuccess: () => invalidatePayroll(queryClient),
  });
}
