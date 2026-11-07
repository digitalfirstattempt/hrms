import { useMutation } from "@tanstack/react-query";
import { api } from "@/lib/api/client";
import { unwrap } from "@/lib/api/errors";
import type { components } from "@/lib/api/schema";

export type RegisterAgencyBody = components["schemas"]["RegisterAgencyDto"];

/** `POST /agency-registrations/public`. No session; the answer is one receipt whatever the address is. */
export function useRegisterAgency() {
  return useMutation({
    mutationFn: (body: RegisterAgencyBody) => unwrap(api.POST("/agency-registrations/public", { body })),
  });
}

/** `POST /agency-registrations/public/resend`: another confirmation link, same receipt for any address. */
export function useResendVerification() {
  return useMutation({
    mutationFn: (email: string) => unwrap(api.POST("/agency-registrations/public/resend", { body: { email } })),
  });
}

/** `POST /agency-registrations/public/verify`: confirms the email behind the link's token. */
export function useVerifyAgencyEmail() {
  return useMutation({
    mutationFn: (token: string) => unwrap(api.POST("/agency-registrations/public/verify", { body: { token } })),
  });
}
