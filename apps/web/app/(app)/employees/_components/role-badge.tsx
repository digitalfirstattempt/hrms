import { ROLE_LABEL, type Role } from "@fa/shared";
import { cn } from "@/lib/utils";

const ROLE_TONE: Record<Role, string> = {
  BOSS: "bg-role-owner/10 text-role-owner",
  MANAGER: "bg-role-manager/10 text-role-manager",
  TL: "bg-role-tl/10 text-role-tl",
  RECRUITER: "bg-role-recruiter/10 text-role-recruiter",
  ACCOUNTS: "bg-role-accounts/10 text-role-accounts",
};

/** Role pill in the role's colour (`docs/design-system.md` → role tokens). */
export function RoleBadge({ role }: { role: Role }) {
  return (
    <span className={cn("inline-flex h-5 items-center rounded-full px-2 text-xs font-medium whitespace-nowrap", ROLE_TONE[role])}>
      {ROLE_LABEL[role]}
    </span>
  );
}
