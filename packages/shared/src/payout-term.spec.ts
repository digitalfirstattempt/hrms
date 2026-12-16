import { describe, expect, it } from "vitest";
import { payoutAmountPaise, payoutMarginPaise, payoutTermError, MAX_PAYOUT_SLABS, PAYOUT_AMOUNT_TOO_LARGE, type PayoutTermValues } from "./requirements.js";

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

  it("names the maximum for an amount over 2^31 - 1 paise, and takes the maximum itself (T-2412)", () => {
    const max = 2 ** 31 - 1;
    expect(PAYOUT_AMOUNT_TOO_LARGE).toBe("An amount per joining can be at most ₹2,14,74,836.47.");
    expect(payoutTermError({ ...base, amountPaise: max })).toBeNull();
    expect(payoutTermError({ ...base, amountPaise: max + 1 })).toBe(PAYOUT_AMOUNT_TOO_LARGE);
    expect(payoutTermError({ ...base, amountPaise: 10 ** 12 })).toBe(PAYOUT_AMOUNT_TOO_LARGE);
    expect(payoutTermError({ ...base, kind: "CLOSURE_SLAB", slabs: [{ fromJoinings: 1, amountPaise: max }] })).toBeNull();
    expect(payoutTermError({ ...base, kind: "CLOSURE_SLAB", slabs: [{ fromJoinings: 1, amountPaise: max + 1 }] })).toBe(PAYOUT_AMOUNT_TOO_LARGE);
    // Zero still asks for a value above zero.
    expect(payoutTermError({ ...base, kind: "CLOSURE_SLAB", slabs: [{ fromJoinings: 1, amountPaise: 0 }] })).toMatch(/above zero/);
    // An over-max fraction is not a whole amount: it gets the "enter" sentence, not the maximum.
    expect(payoutTermError({ ...base, amountPaise: max + 0.5 })).toBe("Enter the amount per joining.");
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

describe("payoutMarginPaise (T-2431, CH-04)", () => {
  const flat = (amountPaise: number): PayoutTermValues => ({ ...base, amountPaise });
  const percent = (basisPoints: number): PayoutTermValues => ({ ...base, kind: "PERCENT_OF_REVENUE", basisPoints });
  const slab = (slabs: { fromJoinings: number; amountPaise: number }[]): PayoutTermValues => ({
    ...base,
    kind: "CLOSURE_SLAB",
    slabs,
  });

  it("flat above the client fee gives a negative margin (Rs 72,000 against Rs 49,980)", () => {
    expect(payoutMarginPaise(flat(7_200_000), 4_998_000)).toEqual({
      maxPayoutPaise: 7_200_000,
      marginPaise: -2_202_000,
      negativeMargin: true,
    });
  });

  it("flat below the fee gives a positive margin, equal to the fee gives zero and no warning", () => {
    expect(payoutMarginPaise(flat(3_000_000), 4_998_000)).toEqual({
      maxPayoutPaise: 3_000_000,
      marginPaise: 1_998_000,
      negativeMargin: false,
    });
    expect(payoutMarginPaise(flat(4_998_000), 4_998_000)).toEqual({
      maxPayoutPaise: 4_998_000,
      marginPaise: 0,
      negativeMargin: false,
    });
  });

  it("slab is read at its richest tier whatever the order of the tiers", () => {
    const t = slab([
      { fromJoinings: 5, amountPaise: 6_000_000 },
      { fromJoinings: 1, amountPaise: 2_000_000 },
    ]);
    expect(payoutMarginPaise(t, 4_998_000)).toEqual({
      maxPayoutPaise: 6_000_000,
      marginPaise: -1_002_000,
      negativeMargin: true,
    });
    expect(payoutMarginPaise(slab([{ fromJoinings: 3, amountPaise: 100 }]), 1_000)?.maxPayoutPaise).toBe(100);
  });

  it("a slab that pays most at a lower tier uses that tier", () => {
    const t = slab([
      { fromJoinings: 1, amountPaise: 900 },
      { fromJoinings: 4, amountPaise: 500 },
    ]);
    expect(payoutMarginPaise(t, 1_000)?.maxPayoutPaise).toBe(900);
  });

  it("percent is a share of one joining's fee, rounded down, and never passes the fee", () => {
    expect(payoutMarginPaise(percent(1200), 4_998_000)).toEqual({
      maxPayoutPaise: 599_760,
      marginPaise: 4_398_240,
      negativeMargin: false,
    });
    expect(payoutMarginPaise(percent(10_000), 4_998_000)).toEqual({
      maxPayoutPaise: 4_998_000,
      marginPaise: 0,
      negativeMargin: false,
    });
    expect(payoutMarginPaise(percent(1), 99)).toEqual({ maxPayoutPaise: 0, marginPaise: 99, negativeMargin: false });
  });

  it("a zero fee makes any flat payout negative", () => {
    expect(payoutMarginPaise(flat(1), 0)).toEqual({ maxPayoutPaise: 1, marginPaise: -1, negativeMargin: true });
    expect(payoutMarginPaise(percent(500), 0)).toEqual({ maxPayoutPaise: 0, marginPaise: 0, negativeMargin: false });
  });

  it("an invalid term or a fee that is not whole paise at zero or more gives null", () => {
    expect(payoutMarginPaise(base, 1_000)).toBeNull();
    expect(payoutMarginPaise(flat(100.5), 1_000)).toBeNull();
    expect(payoutMarginPaise(flat(100), -1)).toBeNull();
    expect(payoutMarginPaise(flat(100), 10.5)).toBeNull();
    expect(payoutMarginPaise(flat(100), Number.NaN)).toBeNull();
  });

  it("stays in whole paise", () => {
    const m = payoutMarginPaise(percent(333), 4_999_999);
    expect(Number.isInteger(m?.maxPayoutPaise)).toBe(true);
    expect(Number.isInteger(m?.marginPaise)).toBe(true);
  });
});
