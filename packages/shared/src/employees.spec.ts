import { describe, expect, it } from "vitest";
import { canSeeSalary, canSetSalaryOf, SALARY_ROLES } from "./employees.js";
import { ROLES, type Role } from "./roles.js";

describe("canSeeSalary (D-014)", () => {
  it.each<[Role, boolean]>([
    ["BOSS", true],
    ["ACCOUNTS", true],
    ["MANAGER", false],
    ["TL", false],
    ["RECRUITER", false],
  ])("%s -> %s", (role, allowed) => {
    expect(canSeeSalary(role)).toBe(allowed);
  });

  it("pins the allowed set: the Owner and Accounts only", () => {
    expect([...SALARY_ROLES].sort()).toEqual(["ACCOUNTS", "BOSS"]);
    expect(ROLES.filter(canSeeSalary).sort()).toEqual(["ACCOUNTS", "BOSS"]);
  });

  it("agrees with SALARY_ROLES for every role", () => {
    for (const role of ROLES) {
      expect(canSeeSalary(role)).toBe((SALARY_ROLES as readonly string[]).includes(role));
    }
  });
});

describe("canSetSalaryOf (T-111, D-073)", () => {
  it("the Owner may set anyone's salary under every rule", () => {
    for (const rule of ["all", "belowManager", "none"] as const) {
      for (const target of ROLES) expect(canSetSalaryOf("BOSS", target, rule)).toBe(true);
    }
  });

  it("Accounts follow the rule", () => {
    expect(canSetSalaryOf("ACCOUNTS", "BOSS", "all")).toBe(true);
    expect(canSetSalaryOf("ACCOUNTS", "MANAGER", "all")).toBe(true);
    expect(canSetSalaryOf("ACCOUNTS", "BOSS", "belowManager")).toBe(false);
    expect(canSetSalaryOf("ACCOUNTS", "MANAGER", "belowManager")).toBe(false);
    expect(canSetSalaryOf("ACCOUNTS", "TL", "belowManager")).toBe(true);
    expect(canSetSalaryOf("ACCOUNTS", "RECRUITER", "none")).toBe(false);
  });

  it("no other role sets a salary", () => {
    for (const role of ["MANAGER", "TL", "RECRUITER"] as const) {
      expect(canSetSalaryOf(role, "RECRUITER", "all")).toBe(false);
    }
  });
});
