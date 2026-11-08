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

// Role predicates and lists (T-029). Web and API compare roles through these, never with a role string, so a
// change to who may do what is one edit here. The API still enforces access; in the web they only hide things.

/** The Owner: the only role above every data scope and the only role that may give out any role. */
export const OWNER_ROLE = "BOSS" as const satisfies Role;

export function isOwner(role: Role): role is typeof OWNER_ROLE {
  return role === OWNER_ROLE;
}

export function isManager(role: Role): role is "MANAGER" {
  return role === "MANAGER";
}

export function isRecruiter(role: Role): role is "RECRUITER" {
  return role === "RECRUITER";
}

export function isTeamLead(role: Role): role is "TL" {
  return role === "TL";
}

export function isAccounts(role: Role): role is "ACCOUNTS" {
  return role === "ACCOUNTS";
}

/** Owner and Managers: the roles that manage people, clients, requirements and vendors. */
export const MANAGEMENT_ROLES = ["BOSS", "MANAGER"] as const satisfies readonly Role[];

/** Leadership, Team Lead and Accounts: who opens Clients and Reports (nav) and the Reports permission defaults. */
export const LEADERSHIP_TL_ACCOUNTS = [...MANAGEMENT_ROLES, "TL", "ACCOUNTS"] as const satisfies readonly Role[];

export function canManage(role: Role): role is (typeof MANAGEMENT_ROLES)[number] {
  return MANAGEMENT_ROLES.some((r) => r === role);
}

/** Roles that run a team, so they schedule meetings and assign work: Owner, Manager and Team Lead (also the "lead" dashboard). */
export const SCHEDULING_ROLES = ["BOSS", "MANAGER", "TL"] as const satisfies readonly Role[];

export function canSchedule(role: Role): role is (typeof SCHEDULING_ROLES)[number] {
  return SCHEDULING_ROLES.some((r) => r === role);
}

/** Roles that work the recruiting pipeline and the task board: everyone but Accounts. */
export const RECRUITING_ROLES = ["BOSS", "MANAGER", "TL", "RECRUITER"] as const satisfies readonly Role[];

/** Roles a Manager may create, edit and assign (T-401); the people who do the recruiting work under them. */
export const MANAGER_ASSIGNABLE_ROLES = ["TL", "RECRUITER"] as const satisfies readonly Role[];

/** Whether `caller` may give someone `role`: the Owner any role, a Manager only `MANAGER_ASSIGNABLE_ROLES`. */
export function canAssignRole(caller: Role, role: Role): boolean {
  if (isOwner(caller)) return true;
  return isManager(caller) && MANAGER_ASSIGNABLE_ROLES.some((r) => r === role);
}
