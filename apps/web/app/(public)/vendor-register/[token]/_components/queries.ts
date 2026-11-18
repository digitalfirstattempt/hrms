import { useMutation, useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api/client";
import { ApiError, unwrap } from "@/lib/api/errors";
import type { components } from "@/lib/api/schema";

export type RegisterVendorBody = components["schemas"]["RegisterVendorDto"];

/**
 * Where a registration form came from: a shared link (T-1905, D-1930) or the agency's always-on public page
 * (T-2049, D-2141). Both take the same body; only the route and what a 404 means differ.
 */
export type RegistrationKind = "link" | "agency";

/** The agency name behind the token. No session; a 404 means the link or page is not available and is not retried. */
export function useRegistrationLink(kind: RegistrationKind, token: string) {
  return useQuery({
    queryKey: ["vendor-register", kind, token],
    queryFn: async (): Promise<{ agencyName: string }> =>
      kind === "link"
        ? unwrap(api.GET("/vendor-registration/public/{token}", { params: { path: { token } } }))
        : unwrap(api.GET("/vendor-registration/agency/{token}", { params: { path: { token } } })),
    retry: (count, error) => !(error instanceof ApiError && error.status < 500) && count < 2,
    refetchOnWindowFocus: false,
  });
}

export function useRegisterVendor(kind: RegistrationKind, token: string) {
  return useMutation({
    mutationFn: (body: RegisterVendorBody) =>
      kind === "link"
        ? unwrap(api.POST("/vendor-registration/public/{token}", { params: { path: { token } }, body }))
        : unwrap(api.POST("/vendor-registration/agency/{token}", { params: { path: { token } }, body })),
  });
}
