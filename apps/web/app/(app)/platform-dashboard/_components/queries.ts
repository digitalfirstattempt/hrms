import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api/client";
import { unwrap } from "@/lib/api/errors";

export function usePlatformDashboard(enabled: boolean) {
  return useQuery({
    queryKey: ["platform-dashboard"],
    queryFn: () => unwrap(api.GET("/platform-dashboard")),
    enabled,
  });
}
