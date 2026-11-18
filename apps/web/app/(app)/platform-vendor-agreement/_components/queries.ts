import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api/client";
import { unwrap } from "@/lib/api/errors";
import type { components } from "@/lib/api/schema";

const KEY = "vendor-agreement-terms";

export type VendorAgreementTerms = components["schemas"]["VendorAgreementTermsResponse"];

/** The vendor agreement version in force (`GET /vendor-agreement-terms/current`, T-1652, D-1701). */
export function useCurrentVendorAgreement() {
  return useQuery({
    queryKey: [KEY, "current"],
    queryFn: () => unwrap(api.GET("/vendor-agreement-terms/current")),
  });
}

/** Publishes the next version (`POST /vendor-agreement-terms`, platform admin only, T-1702, D-2201). */
export function usePublishVendorAgreement() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: components["schemas"]["PublishVendorAgreementTermsDto"]) => unwrap(api.POST("/vendor-agreement-terms", { body })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [KEY] }),
  });
}
