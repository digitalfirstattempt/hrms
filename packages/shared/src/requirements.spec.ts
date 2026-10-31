import { describe, expect, it } from "vitest";
import { canSeeRequirementBilling, canSeeRequirementFee, REQUIREMENT_FEE_ROLES } from "./requirements.js";
import { ROLES, type Role } from "./roles.js";

describe("canSeeRequirementFee (D-022)", () => {
  it.each<[Role, boolean]>([
    ["BOSS", true],
    ["MANAGER", true],
    ["TL", true],
    ["RECRUITER", false],
    ["ACCOUNTS", false],
  ])("%s -> %s", (role, allowed) => {
    expect(canSeeRequirementFee(role)).toBe(allowed);
  });

  it("pins the allowed set: Owner, Manager and Team Lead", () => {
    expect(ROLES.filter(canSeeRequirementFee)).toEqual(["BOSS", "MANAGER", "TL"]);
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
