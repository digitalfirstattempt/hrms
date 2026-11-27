import { useCallback } from "react";
import { useQuery } from "@tanstack/react-query";
import { defaultPermission, type PermissionAction, type PermissionModule } from "@fa/shared";
import { api } from "@/lib/api/client";
import { unwrap } from "@/lib/api/errors";
import { useCurrentUser } from "@/lib/session";

/** Starts with `permissions`, so the Settings screen's invalidation after an override refreshes this too. */
export const MY_PERMISSIONS_KEY = ["permissions", "me"] as const;

/** The caller's own effective permissions (`GET /permissions/me`, T-864c, D-661). */
export function useMyPermissions() {
  return useQuery({ queryKey: MY_PERMISSIONS_KEY, queryFn: () => unwrap(api.GET("/permissions/me")), staleTime: 60_000 });
}

/**
 * Whether the signed-in person may do `action` in `module`, for hiding buttons they cannot use. Cosmetic only: the API
 * refuses the call either way. Until the answer arrives (or if it fails) it falls back to the role's default, which is
 * what the person could do before the Owner set any override.
 */
export function useCan(module: PermissionModule, action: PermissionAction): boolean {
  return useCanCheck()(module, action);
}

/** `useCan` as a function, for a list whose permissions are only known at run time (the sidebar's gated children, T-2370). */
export function useCanCheck(): (module: PermissionModule, action: PermissionAction) => boolean {
  const { role } = useCurrentUser();
  const { data } = useMyPermissions();
  return useCallback(
    (module: PermissionModule, action: PermissionAction) => {
      const found = data?.items.find((p) => p.module === module && p.action === action);
      return found ? found.allowed : defaultPermission(role, module, action);
    },
    [role, data],
  );
}
