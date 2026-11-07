import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api/client";
import { unwrap } from "@/lib/api/errors";

/** Every agency's headline usage, one page (`GET /platform/usage`, T-829). */
export function usePlatformUsage(params: { page: number; q?: string }) {
  return useQuery({
    queryKey: ["platform-usage", "list", params],
    queryFn: () => unwrap(api.GET("/platform/usage", { params: { query: params } })),
    placeholderData: keepPreviousData,
  });
}

/** One agency's full analytics for the operator (`GET /platform/usage/:agencyId`). */
export function usePlatformAgencyUsage(agencyId: string) {
  return useQuery({
    queryKey: ["platform-usage", "agency", agencyId],
    queryFn: () => unwrap(api.GET("/platform/usage/{agencyId}", { params: { path: { agencyId } } })),
    enabled: agencyId !== "",
  });
}
