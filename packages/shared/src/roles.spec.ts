import { describe, expect, it } from "vitest";
import {
  canAssignRole,
  canManage,
  canSchedule,
  isAccounts,
  isManager,
  isOwner,
  isRecruiter,
  isRole,
  isTeamLead,
  MANAGEMENT_ROLES,
  MANAGER_ASSIGNABLE_ROLES,
  OWNER_ROLE,
  RECRUITING_ROLES,
  REPORTS_TO,
  ROLE_LABEL,
  ROLES,
  SCHEDULING_ROLES,
  type Role,
} from "./roles.js";

describe("REPORTS_TO", () => {
  it("has a line for every role and nothing else", () => {
    expect(Object.keys(REPORTS_TO).sort()).toEqual([...ROLES].sort());
  });

  it("follows Recruiter → TL → Manager → Owner, and Accounts → Manager", () => {
    expect(REPORTS_TO).toEqual({
      BOSS: null,
      MANAGER: "BOSS",
      TL: "MANAGER",
      RECRUITER: "TL",
      ACCOUNTS: "MANAGER",
    });
  });

  it("leads every role to the Owner without a loop", () => {
    for (const role of ROLES) {
      const seen = new Set<Role>();
      let current: Role | null = role;
      while (current !== null) {
        expect(seen.has(current)).toBe(false);
        seen.add(current);
        current = REPORTS_TO[current];
      }
      expect(seen.has("BOSS")).toBe(true);
    }
  });

  it("has only the Owner at the top", () => {
    expect(ROLES.filter((role) => REPORTS_TO[role] === null)).toEqual(["BOSS"]);
  });
});

describe("ROLE_LABEL", () => {
  it("labels every role", () => {
    expect(Object.keys(ROLE_LABEL).sort()).toEqual([...ROLES].sort());
    expect(ROLE_LABEL.BOSS).toBe("Owner");
  });
});

describe("isRole", () => {
  it("accepts every role", () => {
    for (const role of ROLES) expect(isRole(role)).toBe(true);
  });

  it("rejects anything else", () => {
    for (const value of ["boss", "Owner", "", " BOSS", null, undefined, 1, {}, ["BOSS"]]) {
      expect(isRole(value)).toBe(false);
    }
  });
});

describe("role predicates", () => {
  const who = (test: (role: Role) => boolean) => ROLES.filter(test);

  it("pins who is the Owner and who is a Recruiter", () => {
    expect(who(isOwner)).toEqual(["BOSS"]);
    expect(who(isRecruiter)).toEqual(["RECRUITER"]);
    expect(who(isManager)).toEqual(["MANAGER"]);
    expect(who(isTeamLead)).toEqual(["TL"]);
    expect(who(isAccounts)).toEqual(["ACCOUNTS"]);
    expect(OWNER_ROLE).toBe("BOSS");
  });

  it("pins who manages and who schedules", () => {
    expect(who(canManage)).toEqual(["BOSS", "MANAGER"]);
    expect(who(canSchedule)).toEqual(["BOSS", "MANAGER", "TL"]);
  });

  it("keeps the lists in step with the predicates", () => {
    expect([...MANAGEMENT_ROLES]).toEqual(who(canManage));
    expect([...SCHEDULING_ROLES]).toEqual(who(canSchedule));
    expect([...RECRUITING_ROLES]).toEqual(ROLES.filter((role) => role !== "ACCOUNTS"));
  });

  it("lets the Owner give out any role and a Manager only the roles under them", () => {
    expect(ROLES.every((role) => canAssignRole("BOSS", role))).toBe(true);
    expect(ROLES.filter((role) => canAssignRole("MANAGER", role))).toEqual([...MANAGER_ASSIGNABLE_ROLES]);
    for (const caller of ["TL", "RECRUITER", "ACCOUNTS"] as const) {
      expect(ROLES.some((role) => canAssignRole(caller, role))).toBe(false);
    }
  });
});
