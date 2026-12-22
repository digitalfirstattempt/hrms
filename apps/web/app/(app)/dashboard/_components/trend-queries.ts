import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api/client";
import { unwrap } from "@/lib/api/errors";
import type { components } from "@/lib/api/schema";
import { DASHBOARD_KEY } from "@/lib/query-keys";

export type DashboardTrends = components["schemas"]["DashboardTrendsResponse"];

/**
 * The last six months of the caller's submissions and joinings, or invoiced revenue for Accounts (`GET /dashboard/trends`,
 * T-808). The key starts with the dashboard's, so the provider's after-every-write refresh (T-718) refreshes it too.
 */
export function useDashboardTrends(enabled: boolean) {
  return useQuery({
    queryKey: [...DASHBOARD_KEY, "trends"],
    queryFn: () => unwrap(api.GET("/dashboard/trends")),
    enabled,
  });
}
