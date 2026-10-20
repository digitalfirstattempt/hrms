import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { api } from "@/lib/api/client";
import type { components } from "@/lib/api/schema";
import { errorMessage, unwrap } from "@/lib/api/errors";

export type VendorSession = components["schemas"]["VendorSessionResponse"];
type LoginBody = components["schemas"]["LoginDto"];
type ChangePasswordBody = components["schemas"]["ChangeVendorPasswordDto"];

/** Every query key of the vendor portal starts with this slug, apart from the staff app's keys (T-701, D-041). */
export const VENDOR_PORTAL = "vendor-portal";

/** Query key of the signed-in vendor. A separate session from the staff one (`SESSION_KEY` in `lib/session.ts`). */
export const VENDOR_SESSION_KEY = [VENDOR_PORTAL, "me"] as const;

/** The signed-in vendor from `GET /vendor-portal/auth/me`. A 401 means there is no vendor session. */
export function useVendorSession() {
  return useQuery({ queryKey: VENDOR_SESSION_KEY, queryFn: () => unwrap(api.GET("/vendor-portal/auth/me")) });
}

/** The signed-in vendor, for components rendered inside `VendorGate` (it renders them only once the vendor is known). */
export function useCurrentVendor(): VendorSession {
  const { data } = useVendorSession();
  if (!data) throw new Error("useCurrentVendor must be used inside VendorGate.");
  return data;
}

/** `POST /vendor-portal/auth/login`. The API sets the httpOnly vendor cookie; the body is the vendor. */
export function useVendorLogin() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: LoginBody) => unwrap(api.POST("/vendor-portal/auth/login", { body })),
    onSuccess: (vendor) => {
      queryClient.getQueryCache().clear();
      queryClient.setQueryData(VENDOR_SESSION_KEY, vendor);
    },
  });
}

/** `POST /vendor-portal/auth/logout`, then a full page load of the vendor sign-in, which drops the query cache. */
export function useVendorLogout() {
  return useMutation({
    mutationFn: () => unwrap(api.POST("/vendor-portal/auth/logout")),
    onSuccess: () => window.location.replace("/vendor/login"),
    onError: (error) => toast.error(errorMessage(error)),
  });
}

/**
 * `POST /vendor-portal/auth/password` (T-706). The API ends every open session and answers with a
 * fresh cookie, so this device stays signed in; any other device is sent to the sign-in on its next request.
 */
export function useChangeVendorPassword() {
  return useMutation({ mutationFn: (body: ChangePasswordBody) => unwrap(api.POST("/vendor-portal/auth/password", { body })) });
}
