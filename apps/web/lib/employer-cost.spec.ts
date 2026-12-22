import { describe, expect, it } from "vitest";
import { describeDays, describeEmployerCost, describeEmployerRate, type EmployerCostTerms } from "./employer-cost";

const base: EmployerCostTerms = { kind: "PERCENT_OF_GROSS", value: 1200, capPaise: null, appliesToEmployeeTypes: [], wageCeilingPaise: null, ceilingRule: "CAP_BASE", wageBase: "GROSS", rounding: "PAISE_HALF_UP", effectiveFrom: "2026-04-01", effectiveTo: null };

describe("describeDays", () => {
  it("says from a day, or the two days", () => {
    expect(describeDays(base)).toBe("From 1 Apr 2026");
    expect(describeDays({ ...base, effectiveTo: "2026-09-30" })).toBe("1 Apr 2026 to 30 Sep 2026");
  });
});

describe("describeEmployerCost", () => {
  it("names the basic wage when a cost works on it", () => {
    expect(describeEmployerCost({ ...base, wageBase: "BASIC" })[0]).toBe("12% of basic wage");
  });

  it("lists rate, ceiling, rounding and who", () => {
    expect(describeEmployerCost(base)).toEqual(["12% of gross pay", "everyone"]);
    expect(describeEmployerCost({ ...base, value: 325, wageCeilingPaise: 2_100_000, ceilingRule: "EXEMPT_ABOVE", rounding: "RUPEE_UP", appliesToEmployeeTypes: ["INTERN"] })).toEqual([
      "3.25% of gross pay",
      "nothing owed above ₹21,000 a month",
      "up to the next rupee",
      "Intern",
    ]);
    expect(describeEmployerCost({ ...base, wageCeilingPaise: 1_500_000 })[1]).toBe("on wages up to ₹15,000");
  });
});

describe("describeEmployerRate", () => {
  it("names the wage and its ceiling on a payslip line, without who it applies to", () => {
    expect(describeEmployerRate({ ...base, wageBase: "BASIC", wageCeilingPaise: 1_500_000 })).toEqual(["12% of basic wage", "on wages up to ₹15,000"]);
    expect(describeEmployerRate(base)).toEqual(["12% of gross pay"]);
  });
});
