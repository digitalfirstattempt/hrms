export const ROLES = ["BOSS", "MANAGER", "TL", "RECRUITER", "ACCOUNTS"] as const;
export type Role = (typeof ROLES)[number];

export const ROLE_LABEL: Record<Role, string> = {
  BOSS: "Owner",
  MANAGER: "Manager",
  TL: "Team Lead",
  RECRUITER: "Recruiter",
  ACCOUNTS: "Accounts",
};

export function isRole(value: unknown): value is Role {
  return typeof value === "string" && (ROLES as readonly string[]).includes(value);
}
