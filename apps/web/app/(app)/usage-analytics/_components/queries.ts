import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api/client";
import { unwrap } from "@/lib/api/errors";

/** The agency's own usage analytics (`GET /usage-analytics`, T-829). */
export function useUsageAnalytics() {
  return useQuery({
    queryKey: ["usage-analytics"],
    queryFn: () => unwrap(api.GET("/usage-analytics")),
  });
}
