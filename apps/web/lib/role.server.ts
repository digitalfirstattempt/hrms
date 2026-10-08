import { cookies } from "next/headers";
import { isRole, type Role } from "@fa/shared";
import { DEFAULT_PREVIEW_ROLE, PREVIEW_ROLE_COOKIE } from "@/lib/preview-role";

export async function getRole(): Promise<Role> {
  const value = (await cookies()).get(PREVIEW_ROLE_COOKIE)?.value;
  return isRole(value) ? value : DEFAULT_PREVIEW_ROLE;
}
