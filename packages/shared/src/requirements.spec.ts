import { describe, expect, it } from "vitest";
import { canSeeRequirementBilling, canSeeRequirementFee, canSeeRequirementHistory, REQUIREMENT_ASSIGN_ROLES, REQUIREMENT_FEE_ROLES } from "./requirements.js";
import { ROLES, type Role } from "./roles.js";

describe("canSeeRequirementFee (D-022)", () => {
  it.each<[Role, boolean]>([
    ["BOSS", true],
    ["MANAGER", true],
    ["TL", false],
    ["RECRUITER", false],
    ["ACCOUNTS", true],
  ])("%s -> %s", (role, allowed) => {
    expect(canSeeRequirementFee(role)).toBe(allowed);
  });

  it("pins the allowed set: Owner, Manager and Accounts", () => {
    expect(ROLES.filter(canSeeRequirementFee)).toEqual(["BOSS", "MANAGER", "ACCOUNTS"]);
  });

  it("agrees with REQUIREMENT_FEE_ROLES for every role", () => {
    for (const role of ROLES) {
      expect(canSeeRequirementFee(role)).toBe((REQUIREMENT_FEE_ROLES as readonly string[]).includes(role));
    }
  });
});

describe("canSeeRequirementBilling (T-794)", () => {
  it("pins the allowed set: Owner and Manager", () => {
    expect(ROLES.filter(canSeeRequirementBilling)).toEqual(["BOSS", "MANAGER"]);
  });
});

describe("requirement history and assign roles (T-1730)", () => {
  it("history is Owner and Manager only: a Team Lead sees no fee values", () => {
    expect(ROLES.filter(canSeeRequirementHistory)).toEqual(["BOSS", "MANAGER"]);
  });

  it("a Team Lead still assigns a requirement", () => {
    expect(REQUIREMENT_ASSIGN_ROLES).toContain("TL");
  });
});
