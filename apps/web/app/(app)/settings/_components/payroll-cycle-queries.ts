import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api/client";
import { unwrap } from "@/lib/api/errors";
import type { components } from "@/lib/api/schema";

const CYCLE = "payroll-cycle-policies";

export type PayrollCyclePolicy = components["schemas"]["PayrollCyclePolicyResponse"];
export type PayrollCyclePolicyInput = components["schemas"]["CreatePayrollCyclePolicyDto"];

/** One page of the dated versions of the payroll cycle rules, newest first (`GET /payroll-cycle-policies`, T-1636). */
export function usePayrollCyclePolicies(page: number, pageSize: number) {
  return useQuery({
    queryKey: [CYCLE, "list", page, pageSize],
    queryFn: () => unwrap(api.GET("/payroll-cycle-policies", { params: { query: { page, pageSize } } })),
    placeholderData: keepPreviousData,
  });
}

/** The cycle a month runs with (`GET /payroll-cycle-policies/for-month`). */
export function usePayrollCycleForMonth(month: string) {
  return useQuery({
    queryKey: [CYCLE, "month", month],
    queryFn: () => unwrap(api.GET("/payroll-cycle-policies/for-month", { params: { query: { month } } })),
  });
}

export function useAddPayrollCyclePolicy() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: PayrollCyclePolicyInput) => unwrap(api.POST("/payroll-cycle-policies", { body })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [CYCLE] }),
  });
}
