import { describe, expect, it } from "vitest";
import { POLICY_MANAGING_ROLES, canManagePolicies } from "./policies.js";
import { ROLES } from "./roles.js";

describe("canManagePolicies", () => {
  it("is the Owner and Managers only", () => {
    expect(ROLES.filter(canManagePolicies)).toEqual(["BOSS", "MANAGER"]);
  });

  it("keeps the list in step with the predicate", () => {
    expect([...POLICY_MANAGING_ROLES]).toEqual(ROLES.filter(canManagePolicies));
  });
});
