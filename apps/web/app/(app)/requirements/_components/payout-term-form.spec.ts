import { describe, expect, it } from "vitest";
import { fieldsOfTerm, payoutTermSummary, termBodyOfFields } from "./payout-term-form";

describe("payout term form", () => {
  it("turns a flat amount in rupees into paise", () => {
    expect(termBodyOfFields({ kind: "FLAT_PER_JOINING", amount: "5,000", percent: "", slabs: "" })).toEqual({
      body: { kind: "FLAT_PER_JOINING", amountPaise: 500000, basisPoints: null, slabs: null },
    });
  });
  it("turns a percent into basis points", () => {
    expect(termBodyOfFields({ kind: "PERCENT_OF_REVENUE", amount: "", percent: "8.33", slabs: "" })).toEqual({
      body: { kind: "PERCENT_OF_REVENUE", amountPaise: null, basisPoints: 833, slabs: null },
    });
  });
  it("reads slab lines and refuses a bad line", () => {
    const ok = termBodyOfFields({ kind: "CLOSURE_SLAB", amount: "", percent: "", slabs: "1 4000\n3 8000" });
    expect(ok).toMatchObject({ body: { slabs: [{ fromJoinings: 1, amountPaise: 400000 }, { fromJoinings: 3, amountPaise: 800000 }] } });
    expect(termBodyOfFields({ kind: "CLOSURE_SLAB", amount: "", percent: "", slabs: "three 8000" })).toHaveProperty("error");
  });
  it("refuses an empty amount or percent with the shared sentence", () => {
    expect(termBodyOfFields({ kind: "FLAT_PER_JOINING", amount: "", percent: "", slabs: "" })).toEqual({ error: "Enter the amount per joining." });
    expect(termBodyOfFields({ kind: "PERCENT_OF_REVENUE", amount: "", percent: "", slabs: "" })).toHaveProperty("error");
    expect(termBodyOfFields({ kind: "FLAT_PER_JOINING", amount: "12.345", percent: "", slabs: "" })).toHaveProperty("error");
  });
  it("round-trips a saved term and words it", () => {
    const t = { kind: "CLOSURE_SLAB" as const, amountPaise: null, basisPoints: null, slabs: [{ fromJoinings: 2, amountPaise: 600000 }] };
    expect(fieldsOfTerm(t).slabs).toBe("2 6000");
    expect(payoutTermSummary(t)).toContain("2+ joinings");
    expect(payoutTermSummary({ kind: "PERCENT_OF_REVENUE", amountPaise: null, basisPoints: 500, slabs: null })).toBe("5% of revenue received");
  });
});
