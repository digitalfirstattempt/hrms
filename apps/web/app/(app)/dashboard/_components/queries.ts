import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api/client";
import { unwrap } from "@/lib/api/errors";
import type { components } from "@/lib/api/schema";
import { DASHBOARD_KEY } from "@/lib/query-keys";

export type Dashboard = components["schemas"]["DashboardResponse"];
export type DashboardTile = components["schemas"]["DashboardTile"];

/** The signed-in role's KPI tiles and pipeline strip (`GET /dashboard`), counted by the API. */
export function useDashboard() {
  return useQuery({
    queryKey: DASHBOARD_KEY,
    queryFn: () => unwrap(api.GET("/dashboard")),
  });
}

/**
 * `GET /dashboard/my-vendors` (Recruiter and Team Lead): the mapped vendors and the partner applications (T-2339). One
 * key under `DASHBOARD_KEY`, so the My vendors and Partner applications cards share one fetch and a write marks it stale.
 */
export function useMyVendors(enabled: boolean) {
  return useQuery({
    queryKey: [...DASHBOARD_KEY, "my-vendors"],
    queryFn: () => unwrap(api.GET("/dashboard/my-vendors")),
    enabled,
  });
}
