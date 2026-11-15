import { describe, expect, it } from "vitest";
import { payoutAmountPaise, payoutTermError, MAX_PAYOUT_SLABS, type PayoutTermValues } from "./requirements.js";

const base: PayoutTermValues = { kind: "FLAT_PER_JOINING", amountPaise: null, basisPoints: null, slabs: null };

describe("payoutTermError (T-1733)", () => {
  it("accepts one valid term of each kind", () => {
    expect(payoutTermError({ ...base, amountPaise: 500000 })).toBeNull();
    expect(payoutTermError({ ...base, kind: "PERCENT_OF_REVENUE", basisPoints: 250 })).toBeNull();
    expect(
      payoutTermError({ ...base, kind: "CLOSURE_SLAB", slabs: [{ fromJoinings: 1, amountPaise: 100 }, { fromJoinings: 5, amountPaise: 200 }] }),
    ).toBeNull();
  });

  it("refuses a missing, zero or fractional amount", () => {
    expect(payoutTermError(base)).toMatch(/amount/);
    expect(payoutTermError({ ...base, amountPaise: 0 })).toMatch(/amount/);
    expect(payoutTermError({ ...base, amountPaise: 1.5 })).toMatch(/amount/);
  });

  it("refuses a percent outside 0.01 to 100", () => {
    expect(payoutTermError({ ...base, kind: "PERCENT_OF_REVENUE", basisPoints: 0 })).toMatch(/percent/);
    expect(payoutTermError({ ...base, kind: "PERCENT_OF_REVENUE", basisPoints: 10001 })).toMatch(/percent/);
    expect(payoutTermError({ ...base, kind: "PERCENT_OF_REVENUE", basisPoints: 10000 })).toBeNull();
  });

  it("refuses fields of another kind", () => {
    expect(payoutTermError({ ...base, amountPaise: 5, basisPoints: 100 })).toMatch(/only an amount/);
    expect(payoutTermError({ ...base, kind: "PERCENT_OF_REVENUE", basisPoints: 100, amountPaise: 5 })).toMatch(/only a percent/);
    expect(payoutTermError({ ...base, kind: "CLOSURE_SLAB", amountPaise: 5, slabs: [{ fromJoinings: 1, amountPaise: 1 }] })).toMatch(/only slab/);
  });

  it("refuses an empty, duplicated, bad or oversized slab", () => {
    expect(payoutTermError({ ...base, kind: "CLOSURE_SLAB", slabs: [] })).toMatch(/at least one/);
    expect(
      payoutTermError({ ...base, kind: "CLOSURE_SLAB", slabs: [{ fromJoinings: 2, amountPaise: 1 }, { fromJoinings: 2, amountPaise: 3 }] }),
    ).toMatch(/same joining count/);
    expect(payoutTermError({ ...base, kind: "CLOSURE_SLAB", slabs: [{ fromJoinings: 0, amountPaise: 1 }] })).toMatch(/above zero/);
    const many = Array.from({ length: MAX_PAYOUT_SLABS + 1 }, (_, i) => ({ fromJoinings: i + 1, amountPaise: 1 }));
    expect(payoutTermError({ ...base, kind: "CLOSURE_SLAB", slabs: many })).toMatch(/at most/);
  });
});

describe("payoutAmountPaise (T-1733)", () => {
  const none = { joinings: 0, revenueReceivedPaise: 0 };
  const slab: PayoutTermValues = {
    ...base,
    kind: "CLOSURE_SLAB",
    slabs: [
      { fromJoinings: 5, amountPaise: 200 },
      { fromJoinings: 1, amountPaise: 100 },
    ],
  };

  it("flat pays the amount for each joining", () => {
    const t = { ...base, amountPaise: 500000 };
    expect(payoutAmountPaise(t, { ...none, joinings: 3 })).toBe(1_500_000);
    expect(payoutAmountPaise(t, none)).toBe(0);
  });

  it("slab pays the reached tier for every joining, nothing below the first tier", () => {
    expect(payoutAmountPaise(slab, none)).toBe(0);
    expect(payoutAmountPaise(slab, { ...none, joinings: 1 })).toBe(100);
    expect(payoutAmountPaise(slab, { ...none, joinings: 4 })).toBe(400);
    expect(payoutAmountPaise(slab, { ...none, joinings: 5 })).toBe(1000);
    expect(payoutAmountPaise(slab, { ...none, joinings: 9 })).toBe(1800);
    const late = { ...slab, slabs: [{ fromJoinings: 3, amountPaise: 50 }] };
    expect(payoutAmountPaise(late, { ...none, joinings: 2 })).toBe(0);
  });

  it("percent reads revenue received, rounds down, ignores joinings", () => {
    const t: PayoutTermValues = { ...base, kind: "PERCENT_OF_REVENUE", basisPoints: 250 };
    expect(payoutAmountPaise(t, { joinings: 9, revenueReceivedPaise: 1_000_000 })).toBe(25_000);
    expect(payoutAmountPaise(t, { joinings: 1, revenueReceivedPaise: 99 })).toBe(2);
    expect(payoutAmountPaise(t, { joinings: 1, revenueReceivedPaise: 0 })).toBe(0);
  });

  it("an invalid term or a negative basis pays 0", () => {
    expect(payoutAmountPaise(base, { ...none, joinings: 2 })).toBe(0);
    expect(payoutAmountPaise({ ...base, amountPaise: 100 }, { joinings: -3, revenueReceivedPaise: -1 })).toBe(0);
  });
});
