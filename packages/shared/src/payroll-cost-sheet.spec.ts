import { describe, expect, it } from "vitest";
import { COST_SHEET_EXPORT_FORMATS, COST_SHEET_EXPORT_LABEL, COST_SHEET_EXPORT_MAX_ROWS, COST_SHEET_READ_ROLES, canReadCostSheet, costSheetTotal } from "./payroll-cost-sheet.js";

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
  it("adds pay, benefits, adjustments, employer contributions and final settlements", () => {
    expect(costSheetTotal({ grossPaise: 100_000, benefitsPaise: 5_000, adjustmentsPaise: -2_000, employerContributionsPaise: 12_000, settlementPaise: 30_000 })).toBe(145_000);
  });
});

describe("cost sheet download", () => {
  it("offers CSV and Excel and caps a file at 5000 client sites", () => {
    expect(COST_SHEET_EXPORT_FORMATS).toEqual(["CSV", "XLSX"]);
    expect(COST_SHEET_EXPORT_LABEL).toEqual({ CSV: "CSV", XLSX: "Excel" });
    expect(COST_SHEET_EXPORT_MAX_ROWS).toBe(5000);
  });
});
