import { describe, expect, it } from "vitest";
import { ROLES } from "./roles.js";
import { canReadCostSheet, costSheetTotal } from "./payroll-cost-sheet.js";

describe("canReadCostSheet", () => {
  it("is the Owner, Manager and Accounts", () => {
    expect(ROLES.filter(canReadCostSheet)).toEqual(["BOSS", "MANAGER", "ACCOUNTS"].filter((r) => (ROLES as readonly string[]).includes(r)));
    expect(canReadCostSheet("TL")).toBe(false);
    expect(canReadCostSheet("RECRUITER")).toBe(false);
  });
});

describe("costSheetTotal", () => {
  it("adds pay, benefits, adjustments and employer contributions", () => {
    expect(costSheetTotal({ grossPaise: 100_000, benefitsPaise: 5_000, adjustmentsPaise: -2_000, employerContributionsPaise: 12_000 })).toBe(115_000);
  });
});
