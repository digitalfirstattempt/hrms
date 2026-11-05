import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { api } from "@/lib/api/client";
import type { components } from "@/lib/api/schema";
import { errorMessage, unwrap } from "@/lib/api/errors";

export type SessionUser = components["schemas"]["SessionUser"];
type LoginBody = components["schemas"]["LoginDto"];
type ChangePasswordBody = components["schemas"]["ChangePasswordDto"];

/** Query key of the signed-in user. Every other module key starts with its own slug. */
export const SESSION_KEY = ["auth", "me"] as const;

/** The signed-in user from `GET /auth/me`. A 401 means there is no session. */
export function useSession() {
  return useQuery({ queryKey: SESSION_KEY, queryFn: () => unwrap(api.GET("/auth/me")) });
}

/** The signed-in user, for components rendered inside `SessionGate` (it renders them only once the user is known). */
export function useCurrentUser(): SessionUser {
  const { data } = useSession();
  if (!data) throw new Error("useCurrentUser must be used inside SessionGate.");
  return data;
}

export type MfaChallenge = components["schemas"]["MfaChallengeResponse"];

/** A 202 answer (a second factor is still needed) carries `challenge`; a finished sign-in is the user. */
export function isMfaChallenge(outcome: SessionUser | MfaChallenge): outcome is MfaChallenge {
  return "challenge" in outcome;
}

/**
 * `POST /auth/login`. The API sets the httpOnly session cookie; the body is the user.
 * Cached queries are dropped first, so nothing cached for a previous (expired) session is shown to this user.
 * An account with two-step verification gets a 202 and no cookie (T-866): the answer is the challenge to finish with a code,
 * and nothing is cached yet.
 */
export function useLogin() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: LoginBody) => unwrap(api.POST("/auth/login", { body })) as Promise<SessionUser | MfaChallenge>,
    onSuccess: (outcome) => {
      if (isMfaChallenge(outcome)) return;
      queryClient.getQueryCache().clear();
      queryClient.setQueryData(SESSION_KEY, outcome);
    },
  });
}

/**
 * `POST /auth/logout`, then a full page load of `/login`. The page load drops the whole query cache
 * (it belongs to this user). Clearing it in place would re-render the shell without a user first.
 */
export function useLogout() {
  return useMutation({
    mutationFn: () => unwrap(api.POST("/auth/logout")),
    onSuccess: () => window.location.replace("/login"),
    onError: (error) => toast.error(errorMessage(error)),
  });
}

/**
 * `POST /auth/password` (T-787, D-122): the signed-in user's own password, checked against the current one.
 * The API ends every other session and sets a fresh cookie, so this device stays signed in.
 */
export function useChangePassword() {
  return useMutation({ mutationFn: (body: ChangePasswordBody) => unwrap(api.POST("/auth/password", { body })) });
}
