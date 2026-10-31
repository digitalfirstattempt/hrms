import { ACTIVITY_REFETCH_MS } from "@fa/shared";
import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api/client";
import { unwrap } from "@/lib/api/errors";
import type { components } from "@/lib/api/schema";
import { DASHBOARD_KEY } from "@/lib/query-keys";

export type ActivityFeed = components["schemas"]["ActivityFeedResponse"];
export type ActivityEvent = components["schemas"]["ActivityEvent"];

/**
 * The newest events in the caller's data scope (`GET /dashboard/activity`, T-792). It asks again every 30 seconds while the
 * tab is visible (no websockets), and its key starts with the dashboard's, so a write made in this tab refreshes it at once.
 * Other roles never call it (the API answers 403); the widget asks only for roles that may open it.
 */
export function useActivityFeed(enabled: boolean) {
  return useQuery({
    queryKey: [...DASHBOARD_KEY, "activity"],
    queryFn: () => unwrap(api.GET("/dashboard/activity")),
    refetchInterval: ACTIVITY_REFETCH_MS,
    enabled,
  });
}
