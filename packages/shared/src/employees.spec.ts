import { describe, expect, it } from "vitest";
import { canSeeSalary, SALARY_ROLES } from "./employees.js";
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
