import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api/client";
import { unwrap } from "@/lib/api/errors";
import type { components } from "@/lib/api/schema";
import { SESSION_KEY, type SessionUser } from "@/lib/session";

/** Two-step verification (T-866, F-133, D-327 to D-329): the sign-in steps and the person's own Settings. */
export type MfaStatus = components["schemas"]["MfaStatusResponse"];
export type MfaSetup = components["schemas"]["MfaSetupResponse"];

const MFA_KEY = ["auth", "mfa"] as const;

/** Makes a finished sign-in the session: cached data of an earlier session is dropped first, like `useLogin`. */
export function useAdoptSession() {
  const queryClient = useQueryClient();
  return (user: SessionUser) => {
    queryClient.getQueryCache().clear();
    queryClient.setQueryData(SESSION_KEY, user);
  };
}

/** `POST /auth/mfa/verify`: the challenge of a right password and a code. The API sets the cookie. */
export function useMfaVerify() {
  return useMutation({
    mutationFn: (body: { challenge: string; code: string }) => unwrap(api.POST("/auth/mfa/verify", { body })),
  });
}

/** `POST /auth/mfa/enrol/start`: the secret a person who must enrol types into their app. */
export function useMfaEnrolStart() {
  return useMutation({
    mutationFn: (challenge: string) => unwrap(api.POST("/auth/mfa/enrol/start", { body: { challenge } })),
  });
}

/** `POST /auth/mfa/enrol/confirm`: the first code; answers the user and the recovery codes (shown once). */
export function useMfaEnrolConfirm() {
  return useMutation({
    mutationFn: (body: { challenge: string; code: string }) => unwrap(api.POST("/auth/mfa/enrol/confirm", { body })),
  });
}

/** `GET /auth/mfa`: whether this person has it on, whether their role must, and how many recovery codes are left. */
export function useMfaStatus() {
  return useQuery({ queryKey: MFA_KEY, queryFn: () => unwrap(api.GET("/auth/mfa")) });
}

/** `POST /auth/mfa/setup`: a new secret to scan or type in. Nothing is on until `useMfaEnable` confirms a code. */
export function useMfaSetup() {
  return useMutation({ mutationFn: () => unwrap(api.POST("/auth/mfa/setup")) });
}

export function useMfaEnable() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (code: string) => unwrap(api.POST("/auth/mfa/enable", { body: { code } })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: MFA_KEY }),
  });
}

export function useMfaRenewCodes() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (code: string) => unwrap(api.POST("/auth/mfa/recovery-codes", { body: { code } })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: MFA_KEY }),
  });
}

export function useMfaDisable() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: { password: string; code: string }) => unwrap(api.POST("/auth/mfa/disable", { body })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: MFA_KEY }),
  });
}

/**
 * `POST /auth/mfa/:userId/reset` (Owner): clears a person's second factor and signs their devices out. `code` is the Owner's
 * own current code or a recovery code; the API requires it when the Owner has two-step verification on (D-329).
 */
export function useResetMfa() {
  return useMutation({
    mutationFn: ({ userId, code }: { userId: string; code?: string }) =>
      unwrap(api.POST("/auth/mfa/{userId}/reset", { params: { path: { userId } }, body: code ? { code } : {} })),
  });
}
