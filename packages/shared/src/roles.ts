export const ROLES = ["BOSS", "MANAGER", "TL", "RECRUITER", "ACCOUNTS"] as const;
export type Role = (typeof ROLES)[number];

export const ROLE_LABEL: Record<Role, string> = {
  BOSS: "Owner",
  MANAGER: "Manager",
  TL: "Team Lead",
  RECRUITER: "Recruiter",
  ACCOUNTS: "Accounts",
};

/** Reporting line: who each role reports to. The Owner reports to no one. */
export const REPORTS_TO: Record<Role, Role | null> = {
  BOSS: null,
  MANAGER: "BOSS",
  TL: "MANAGER",
  RECRUITER: "TL",
  ACCOUNTS: "MANAGER",
};

export function isRole(value: unknown): value is Role {
  return typeof value === "string" && (ROLES as readonly string[]).includes(value);
}
