import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api/client";
import { unwrap } from "@/lib/api/errors";
import type { components } from "@/lib/api/schema";

export type Dashboard = components["schemas"]["DashboardResponse"];
export type DashboardTile = components["schemas"]["DashboardTile"];

/** The signed-in role's KPI tiles and pipeline strip (`GET /dashboard`), counted by the API. */
export function useDashboard() {
  return useQuery({
    queryKey: ["dashboard"],
    queryFn: () => unwrap(api.GET("/dashboard")),
  });
}
