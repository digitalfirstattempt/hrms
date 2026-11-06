import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api/client";
import { unwrap } from "@/lib/api/errors";
import type { components } from "@/lib/api/schema";

export type StaffingExtra = components["schemas"]["StaffingExtraResponse"];
export type RecordExtraBody = components["schemas"]["RecordStaffingExtraDto"];
export type ApproveExtraBody = components["schemas"]["ApproveStaffingExtraDto"];

/** Under the invoices slug: a billed or released amount moves the invoice module too (queries.ts). */
const KEY = ["invoices", "staffing-extras"] as const;
const PAGE_SIZE = 10;

/** One client and month's overtime, incentives and reimbursements (`GET /clients/:id/staffing-extras`, T-906). */
export function useStaffingExtras(clientId: string, month: string, page: number) {
  return useQuery({
    queryKey: [...KEY, clientId, month, page],
    queryFn: () => unwrap(api.GET("/clients/{clientId}/staffing-extras", { params: { path: { clientId }, query: { month, page, pageSize: PAGE_SIZE } } })),
    placeholderData: keepPreviousData,
  });
}

function useRefresh() {
  const queryClient = useQueryClient();
  return () => queryClient.invalidateQueries({ queryKey: [...KEY] });
}

export function useRecordExtra(clientId: string) {
  const refresh = useRefresh();
  return useMutation({
    mutationFn: (body: RecordExtraBody) => unwrap(api.POST("/clients/{clientId}/staffing-extras", { params: { path: { clientId } }, body })),
    onSuccess: refresh,
  });
}

export function useApproveExtra(clientId: string) {
  const refresh = useRefresh();
  return useMutation({
    mutationFn: ({ id, body }: { id: string; body: ApproveExtraBody }) =>
      unwrap(api.POST("/clients/{clientId}/staffing-extras/{id}/approve", { params: { path: { clientId, id } }, body })),
    onSuccess: refresh,
  });
}

export function useCancelExtra(clientId: string) {
  const refresh = useRefresh();
  return useMutation({
    mutationFn: ({ id, reason }: { id: string; reason: string }) =>
      unwrap(api.POST("/clients/{clientId}/staffing-extras/{id}/cancel", { params: { path: { clientId, id } }, body: { reason } })),
    onSuccess: refresh,
  });
}

export { PAGE_SIZE as EXTRAS_PAGE_SIZE };
