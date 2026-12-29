import { keepPreviousData, useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { nextPickerPage, PICKER_PAGE_SIZE } from "@/components/patterns/option-picker";
import { api } from "@/lib/api/client";
import { unwrap } from "@/lib/api/errors";
import { invalidateEarnings } from "@/lib/query-keys";
import type { components, operations } from "@/lib/api/schema";

export type Incentive = components["schemas"]["IncentiveResponse"];
export type IncentiveRule = components["schemas"]["IncentiveRuleResponse"];
export type IncentiveParams = NonNullable<operations["IncentivesController_list"]["parameters"]["query"]>;
export type ExpectedIncentiveParams = NonNullable<operations["IncentivesController_expected"]["parameters"]["query"]>;
export type CreateRuleBody = components["schemas"]["CreateIncentiveRuleDto"];
export type UpdateRuleBody = components["schemas"]["UpdateIncentiveRuleDto"];
export type PayBody = components["schemas"]["PayIncentiveDto"];

const INCENTIVES = "incentives";

/** One page of incentives in the caller's scope (`GET /incentives`), with what is pending, approved and paid over every match. */
export function useIncentives(params: IncentiveParams) {
  return useQuery({
    queryKey: [INCENTIVES, "list", params],
    queryFn: () => unwrap(api.GET("/incentives", { params: { query: params } })),
    placeholderData: keepPreviousData,
  });
}

/** One page of the joined candidates whose incentive is not raised yet, with the amount and due day (`GET /incentives/expected`, T-2514). */
export function useExpectedIncentives(params: ExpectedIncentiveParams) {
  return useQuery({
    queryKey: [INCENTIVES, "expected", params],
    queryFn: () => unwrap(api.GET("/incentives/expected", { params: { query: params } })),
    placeholderData: keepPreviousData,
  });
}

/** The caller's own incentives as expected, received, due, overdue and held, tied to the client's receipts (`GET /incentives/earnings`, T-2155). */
export function useMyIncentiveEarnings(enabled = true) {
  return useQuery({
    queryKey: [INCENTIVES, "earnings"],
    queryFn: () => unwrap(api.GET("/incentives/earnings")),
    enabled,
  });
}

/** One page of the rules the caller may read (`GET /incentive-rules`). */
export function useIncentiveRules(params: { page: number; pageSize: number }, enabled = true) {
  return useQuery({
    queryKey: [INCENTIVES, "rules", params],
    queryFn: () => unwrap(api.GET("/incentive-rules", { params: { query: params } })),
    placeholderData: keepPreviousData,
    enabled,
  });
}

/** Clients to pick for a rule's optional client filter (`GET /clients`, a small page at a time with the next page on scroll, T-2444b). */
export function useRuleClientOptions(q: string) {
  return useInfiniteQuery({
    queryKey: [INCENTIVES, "clients", q],
    queryFn: ({ pageParam }) => unwrap(api.GET("/clients", { params: { query: { q: q || undefined, page: pageParam, pageSize: PICKER_PAGE_SIZE } } })),
    initialPageParam: 1,
    getNextPageParam: nextPickerPage,
    placeholderData: keepPreviousData,
  });
}

/** Every write changes the lists, the tiles and the amount on Joinings and Lineups; a payment can also change a payslip's lines. */
function useRefreshIncentives() {
  const queryClient = useQueryClient();
  return () => invalidateEarnings(queryClient);
}

/** Raises what has matured since (`POST /incentives/refresh`): how many new, and joinings a percent rule could not price. */
export function useRefreshSweep() {
  const refresh = useRefreshIncentives();
  return useMutation({
    mutationFn: () => unwrap(api.POST("/incentives/refresh")),
    onSuccess: refresh,
  });
}

export function useApproveIncentive() {
  const refresh = useRefreshIncentives();
  return useMutation({
    mutationFn: (id: string) => unwrap(api.POST("/incentives/{id}/approve", { params: { path: { id } } })),
    onSuccess: refresh,
  });
}

/** The three writes that need a reason: reject (pending), cancel (pending or approved) and reverse (a hand payment). */
export type ReasonAction = "reject" | "cancel" | "reverse";

export function useIncentiveReason(action: ReasonAction) {
  const refresh = useRefreshIncentives();
  return useMutation({
    mutationFn: ({ id, reason }: { id: string; reason: string }) => {
      const params = { params: { path: { id } }, body: { reason } };
      if (action === "reject") return unwrap(api.POST("/incentives/{id}/reject", params));
      if (action === "cancel") return unwrap(api.POST("/incentives/{id}/cancel", params));
      return unwrap(api.POST("/incentives/{id}/reverse", params));
    },
    onSuccess: refresh,
  });
}

export function usePayIncentive() {
  const refresh = useRefreshIncentives();
  return useMutation({
    mutationFn: ({ id, body }: { id: string; body: PayBody }) => unwrap(api.POST("/incentives/{id}/pay", { params: { path: { id } }, body })),
    onSuccess: refresh,
  });
}

export function useCreateRule() {
  const refresh = useRefreshIncentives();
  return useMutation({
    mutationFn: (body: CreateRuleBody) => unwrap(api.POST("/incentive-rules", { body })),
    onSuccess: refresh,
  });
}

export function useUpdateRule() {
  const refresh = useRefreshIncentives();
  return useMutation({
    mutationFn: ({ id, body }: { id: string; body: UpdateRuleBody }) => unwrap(api.PATCH("/incentive-rules/{id}", { params: { path: { id } }, body })),
    onSuccess: refresh,
  });
}

export function useArchiveRule() {
  const refresh = useRefreshIncentives();
  return useMutation({
    mutationFn: (id: string) => unwrap(api.POST("/incentive-rules/{id}/archive", { params: { path: { id } } })),
    onSuccess: refresh,
  });
}
