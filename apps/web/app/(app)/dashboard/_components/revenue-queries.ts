import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api/client";
import { unwrap } from "@/lib/api/errors";
import type { components } from "@/lib/api/schema";
import { DASHBOARD_KEY } from "@/lib/query-keys";

export type RevenueChart = components["schemas"]["RevenueChartResponse"];

/**
 * Revenue by month for the Owner and Managers (`GET /dashboard/revenue`, T-780). The key starts with the dashboard's, so
 * the provider's after-every-write refresh (T-718) also refreshes it: raising or voiding an invoice moves the chart.
 * Other roles never call it (the API answers 403); the widget asks only for roles that may open it.
 */
export function useRevenueChart(enabled: boolean) {
  return useQuery({
    queryKey: [...DASHBOARD_KEY, "revenue"],
    queryFn: () => unwrap(api.GET("/dashboard/revenue")),
    enabled,
  });
}
