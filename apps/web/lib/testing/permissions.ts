import { defaultPermission, type PermissionAction, type PermissionModule } from "@fa/shared";
import { useCurrentUser } from "@/lib/session";

/**
 * `useCan` with no Owner override: what the signed-in role holds by default. For a spec whose component is not about
 * overrides: `vi.mock("@/lib/permissions", () => import("@/lib/testing/permissions"))` (needs `@/lib/session` mocked).
 */
export function useCan(module: PermissionModule, action: PermissionAction): boolean {
  return defaultPermission(useCurrentUser().role, module, action);
}
