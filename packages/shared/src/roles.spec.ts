import { describe, expect, it } from "vitest";
import { isRole, REPORTS_TO, ROLE_LABEL, ROLES, type Role } from "./roles.js";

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
