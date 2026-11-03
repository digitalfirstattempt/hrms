import { describe, expect, it } from "vitest";
import {
  canManageDeductionComponents,
  DEDUCTION_COMPONENT_ROLES,
  DEDUCTION_KIND_LABEL,
  EARNING_COMPONENT_ACTION_LABEL,
  EARNING_COMPONENT_ROLES,
  EARNING_KIND_LABEL,
  PAY_COMPONENT_ACTION_LABEL,
  PAY_COMPONENT_ACTIONS,
  PAY_COMPONENT_KIND_LABEL,
  PAY_COMPONENT_KINDS,
} from "./payroll.js";
import { ROLES } from "./roles.js";


/** Every list value has a non-empty label and every label belongs to a list value. */
function expectLabelsMatch(values: readonly string[], labels: Record<string, string>): void {
  expect(Object.keys(labels).sort()).toEqual([...values].sort());
  for (const value of values) expect(labels[value]).toBeTruthy();
}

describe("pay component lists", () => {
  it("labels every kind and action", () => {
    expectLabelsMatch(PAY_COMPONENT_KINDS, PAY_COMPONENT_KIND_LABEL);
    expectLabelsMatch(PAY_COMPONENT_ACTIONS, PAY_COMPONENT_ACTION_LABEL);
  });

  it("points the deduction and earning aliases at the shared lists", () => {
    expect(DEDUCTION_KIND_LABEL).toBe(PAY_COMPONENT_KIND_LABEL);
    expect(EARNING_KIND_LABEL).toBe(PAY_COMPONENT_KIND_LABEL);
    expect(EARNING_COMPONENT_ACTION_LABEL).toBe(PAY_COMPONENT_ACTION_LABEL);
  });
});

describe("canManageDeductionComponents", () => {
  it("allows only the Owner", () => {
    for (const role of ROLES) {
      expect(canManageDeductionComponents(role)).toBe(role === "BOSS");
    }
  });

  it("gives deduction and earning components the same Owner-only access", () => {
    expect([...DEDUCTION_COMPONENT_ROLES]).toEqual(["BOSS"]);
    expect([...EARNING_COMPONENT_ROLES]).toEqual(["BOSS"]);
  });
});
