import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api/client";
import { unwrap } from "@/lib/api/errors";
import type { components } from "@/lib/api/schema";

export type MappedVendor = components["schemas"]["MappedVendorResponse"];

/** One page of the vendors mapped to the signed-in recruiter (`GET /vendor-recruiters/mine`, T-1902). */
export function useMappedVendors(page: number, pageSize: number) {
  return useQuery({
    queryKey: ["mapped-vendors", "list", page, pageSize],
    queryFn: () => unwrap(api.GET("/vendor-recruiters/mine", { params: { query: { page, pageSize } } })),
    placeholderData: keepPreviousData,
  });
}
