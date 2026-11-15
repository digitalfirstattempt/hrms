import { describe, expect, it } from "vitest";
import { payoutTermError, MAX_PAYOUT_SLABS, type PayoutTermValues } from "./requirements.js";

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
