import { describe, expect, it } from "vitest";
import { describeRebate, describeRuleChanges, describeSlabs, rateTextToBasisPoints, type TaxRules } from "./tax";

const RULES: TaxRules = {
  standardDeductionPaise: 5_000_000,
  rebateLimitPaise: 50_000_000,
  rebateMaxPaise: 1_250_000,
  cessBasisPoints: 400,
  slabs: [
    { fromPaise: 0, rateBasisPoints: 0 },
    { fromPaise: 30_000_000, rateBasisPoints: 500 },
    { fromPaise: 60_000_000, rateBasisPoints: 1250 },
  ],
};

describe("rateTextToBasisPoints", () => {
  it("reads 0 to 100 percent with up to two decimals", () => {
    expect(rateTextToBasisPoints("0")).toBe(0);
    expect(rateTextToBasisPoints("5")).toBe(500);
    expect(rateTextToBasisPoints(" 12.5 ")).toBe(1250);
    expect(rateTextToBasisPoints("100")).toBe(10_000);
    expect(rateTextToBasisPoints("0.05")).toBe(5);
  });

  it("refuses everything else", () => {
    for (const text of ["", "abc", "-1", "100.01", "101", "1.234", "5%"]) expect(rateTextToBasisPoints(text)).toBeNull();
  });
});

describe("describeSlabs", () => {
  it("prints each slab up to the next one's start, the last as above", () => {
    expect(describeSlabs(RULES.slabs)).toEqual(["₹0 to ₹3,00,000: 0%", "₹3,00,000 to ₹6,00,000: 5%", "Above ₹6,00,000: 12.5%"]);
  });

  it("prints a single slab from 0 as any income", () => {
    expect(describeSlabs([{ fromPaise: 0, rateBasisPoints: 1000 }])).toEqual(["Any income: 10%"]);
  });
});

describe("describeRebate", () => {
  it("says none when there is no limit", () => {
    expect(describeRebate({ rebateLimitPaise: 0, rebateMaxPaise: 0 })).toBe("None");
    expect(describeRebate(RULES)).toBe("Taxable income up to ₹5,00,000, at most ₹12,500");
  });
});

describe("describeRuleChanges", () => {
  it("lists every part for a first entry", () => {
    expect(describeRuleChanges(null, RULES)).toEqual([
      "Standard deduction: ₹50,000",
      "Rebate: Taxable income up to ₹5,00,000, at most ₹12,500",
      "Cess: 4%",
      "Slabs: ₹0 to ₹3,00,000: 0%; ₹3,00,000 to ₹6,00,000: 5%; Above ₹6,00,000: 12.5%",
    ]);
  });

  it("lists only what moved", () => {
    expect(describeRuleChanges(RULES, { ...RULES, cessBasisPoints: 300 })).toEqual(["Cess: 4% → 3%"]);
  });

  it("is empty when nothing moved", () => {
    expect(describeRuleChanges(RULES, RULES)).toEqual([]);
  });
});
