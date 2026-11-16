import { useMutation, useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api/client";
import { ApiError, unwrap } from "@/lib/api/errors";
import type { components } from "@/lib/api/schema";

export type RegisterVendorBody = components["schemas"]["RegisterVendorDto"];

/** The agency name of the link (`GET /vendor-registration/public/:token`). No session; a 404 means the link is not valid and is not retried. */
export function useRegistrationLink(token: string) {
  return useQuery({
    queryKey: ["vendor-register", token],
    queryFn: () => unwrap(api.GET("/vendor-registration/public/{token}", { params: { path: { token } } })),
    retry: (count, error) => !(error instanceof ApiError && error.status < 500) && count < 2,
    refetchOnWindowFocus: false,
  });
}

export function useRegisterVendor(token: string) {
  return useMutation({
    mutationFn: (body: RegisterVendorBody) => unwrap(api.POST("/vendor-registration/public/{token}", { params: { path: { token } }, body })),
  });
}
