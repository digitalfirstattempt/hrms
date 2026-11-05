import { describe, expect, it } from "vitest";
import { COST_SHEET_READ_ROLES, canReadCostSheet, costSheetTotal } from "./payroll-cost-sheet.js";

describe("canReadCostSheet", () => {
  it("is the Owner, Manager and Accounts", () => {
    expect(COST_SHEET_READ_ROLES).toEqual(["BOSS", "MANAGER", "ACCOUNTS"]);
    expect(canReadCostSheet("BOSS")).toBe(true);
    expect(canReadCostSheet("MANAGER")).toBe(true);
    expect(canReadCostSheet("ACCOUNTS")).toBe(true);
    expect(canReadCostSheet("TL")).toBe(false);
    expect(canReadCostSheet("RECRUITER")).toBe(false);
  });
});

describe("costSheetTotal", () => {
  it("adds pay, benefits, adjustments and employer contributions", () => {
    expect(costSheetTotal({ grossPaise: 100_000, benefitsPaise: 5_000, adjustmentsPaise: -2_000, employerContributionsPaise: 12_000 })).toBe(115_000);
  });
});
