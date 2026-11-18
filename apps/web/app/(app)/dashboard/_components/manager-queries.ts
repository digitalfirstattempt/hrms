import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api/client";
import { unwrap } from "@/lib/api/errors";
import { DASHBOARD_KEY } from "@/lib/query-keys";

/** How many rows each dashboard list asks for: the page the Figma card shows. */
export const SHOWN = 5;

/**
 * Reads for the Owner and Manager dashboard cards that reuse existing routes (T-1654): every key starts with the
 * dashboard's, so the provider's after-every-write refresh also refreshes them. `enabled` keeps a role that
 * may not read the route (the API answers 403) from asking.
 */

/** Hiring progress per client: `GET /reports/CLIENT`, read by column key. */
export function useClientProgress(enabled: boolean) {
  return useQuery({
    queryKey: [...DASHBOARD_KEY, "client-progress"],
    queryFn: () => unwrap(api.GET("/reports/{kind}", { params: { path: { kind: "CLIENT" }, query: { page: 1, pageSize: SHOWN } } })),
    enabled,
  });
}

/** The month's recruiters ranked by the Performance leaderboard (`GET /performance/leaderboard`). */
export function useTopPerformers(month: string, role: "RECRUITER" | "TL", enabled: boolean) {
  return useQuery({
    queryKey: [...DASHBOARD_KEY, "top-performers", month, role],
    queryFn: () => unwrap(api.GET("/performance/leaderboard", { params: { query: { month, role, page: 1, pageSize: SHOWN } } })),
    enabled,
  });
}

/** Invoices still owed, overdue first (`GET /invoices?outstanding=true`). */
export function usePendingInvoices(enabled: boolean) {
  return useQuery({
    queryKey: [...DASHBOARD_KEY, "pending-invoices"],
    queryFn: () => unwrap(api.GET("/invoices", { params: { query: { outstanding: true, page: 1, pageSize: SHOWN } } })),
    enabled,
  });
}

/** Placements ready to bill (`GET /invoices/billable-joinings`). */
export function useBillableJoinings(enabled: boolean) {
  return useQuery({
    queryKey: [...DASHBOARD_KEY, "billable-joinings"],
    queryFn: () => unwrap(api.GET("/invoices/billable-joinings", { params: { query: { page: 1, pageSize: SHOWN } } })),
    enabled,
  });
}

/** The caller's tasks and follow-ups due today or earlier (`GET /tasks?view=MINE`), open ones only. */
export function useTodaysTasks(enabled: boolean) {
  return useQuery({
    queryKey: [...DASHBOARD_KEY, "todays-tasks"],
    queryFn: async () => {
      const [today, overdue] = await Promise.all([
        unwrap(api.GET("/tasks", { params: { query: { view: "MINE", due: "TODAY", page: 1, pageSize: 20 } } })),
        unwrap(api.GET("/tasks", { params: { query: { view: "MINE", due: "OVERDUE", page: 1, pageSize: 20 } } })),
      ]);
      return [...overdue.items, ...today.items].filter((task) => task.status !== "DONE");
    },
    enabled,
  });
}

/** What clients owe and what vendors are owed (`GET /payments/overview`, T-778), for the receivable and payable card (T-2064). */
export function usePaymentTotals(enabled: boolean) {
  return useQuery({
    queryKey: [...DASHBOARD_KEY, "payment-overview"],
    queryFn: () => unwrap(api.GET("/payments/overview")),
    enabled,
  });
}
