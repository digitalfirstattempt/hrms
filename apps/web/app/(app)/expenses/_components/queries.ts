import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api/client";
import { unwrap } from "@/lib/api/errors";
import type { components, operations } from "@/lib/api/schema";

export type Expense = components["schemas"]["ExpenseResponse"];
export type CreateExpenseBody = components["schemas"]["CreateExpenseDto"];
export type ExpenseListParams = NonNullable<operations["ExpensesController_list"]["parameters"]["query"]>;

/** Every key of this module starts with the slug, so one invalidation refreshes the list. */
const EXPENSES = "expenses";

/** One page of expenses (`GET /expenses`) with the total of every match. */
export function useExpenses(params: ExpenseListParams) {
  return useQuery({
    queryKey: [EXPENSES, "list", params],
    queryFn: () => unwrap(api.GET("/expenses", { params: { query: params } })),
    placeholderData: keepPreviousData,
  });
}

export function useCreateExpense() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: CreateExpenseBody) => unwrap(api.POST("/expenses", { body })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [EXPENSES] }),
  });
}

/** Approves (note optional) or rejects (note required) a pending expense. */
export function useDecideExpense() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, decision, note }: { id: string; decision: "approve" | "reject"; note: string }) =>
      decision === "approve"
        ? unwrap(api.POST("/expenses/{id}/approve", { params: { path: { id } }, body: { note: note || null } }))
        : unwrap(api.POST("/expenses/{id}/reject", { params: { path: { id } }, body: { note } })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [EXPENSES] }),
  });
}
