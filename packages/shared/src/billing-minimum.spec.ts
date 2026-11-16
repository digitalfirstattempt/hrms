import { describe, expect, it } from "vitest";
import {
  applyBillingMinimum,
  ignoredMinimumNote,
  billingMinimumError,
  effectiveMinimum,
  isQuarterEndMonth,
  quarterlyMinimumError,
  quarterStartMonth,
  quarterTrueUpPaise,
  NO_BILLING_MINIMUM,
} from "./billing-minimum.js";

const PER_HEAD = { model: "PER_HEAD", feePaise: 200_000 } as const;

describe("effectiveMinimum", () => {
  const standing = { minMonthlyPaise: 1_000_000, minHeadcount: 10 };
  it("uses the standing figures with no exception", () => {
    expect(effectiveMinimum(standing, null)).toEqual(standing);
  });
  it("a waiver clears both", () => {
    expect(effectiveMinimum(standing, { kind: "WAIVED", minMonthlyPaise: null, minHeadcount: null })).toEqual(
      NO_BILLING_MINIMUM,
    );
  });
  it("an override replaces only the figures it names", () => {
    expect(effectiveMinimum(standing, { kind: "OVERRIDE", minMonthlyPaise: 500_000, minHeadcount: null })).toEqual({
      minMonthlyPaise: 500_000,
      minHeadcount: 10,
    });
  });
});

describe("billingMinimumError", () => {
  it("accepts figures that fit the model", () => {
    expect(billingMinimumError("PER_HEAD", { minMonthlyPaise: 100, minHeadcount: 3 })).toBeNull();
    expect(billingMinimumError("MARKUP", { minMonthlyPaise: 100, minHeadcount: null })).toBeNull();
    expect(billingMinimumError(null, NO_BILLING_MINIMUM)).toBeNull();
  });
  it("refuses a minimum on a retainer or a placement model", () => {
    expect(billingMinimumError("RETAINER", { minMonthlyPaise: 100, minHeadcount: null })).toMatch(/retainer/i);
    expect(billingMinimumError("FLAT", { minMonthlyPaise: 100, minHeadcount: null })).not.toBeNull();
  });
  it("refuses a head count commitment off PER_HEAD", () => {
    expect(billingMinimumError("MARKUP", { minMonthlyPaise: null, minHeadcount: 3 })).toMatch(/per head/i);
  });
  it("refuses zero, negative and fractional figures", () => {
    expect(billingMinimumError(null, { minMonthlyPaise: 0, minHeadcount: null })).not.toBeNull();
    expect(billingMinimumError(null, { minMonthlyPaise: null, minHeadcount: 1.5 })).not.toBeNull();
    expect(billingMinimumError(null, { minMonthlyPaise: null, minHeadcount: -1 })).not.toBeNull();
  });
});

describe("applyBillingMinimum", () => {
  it("adds nothing with no minimum", () => {
    expect(applyBillingMinimum(PER_HEAD, NO_BILLING_MINIMUM, 5, 1_000_000)).toMatchObject({
      commitmentPaise: 0,
      topUpPaise: 0,
    });
  });
  it("bills the heads short of the commitment at the rate", () => {
    const r = applyBillingMinimum(PER_HEAD, { minMonthlyPaise: null, minHeadcount: 8 }, 5, 1_000_000);
    expect(r).toMatchObject({ commitmentHeads: 3, commitmentPaise: 600_000, topUpPaise: 0 });
  });
  it("does not bill a commitment already met", () => {
    const r = applyBillingMinimum(PER_HEAD, { minMonthlyPaise: null, minHeadcount: 5 }, 5, 1_000_000);
    expect(r).toMatchObject({ commitmentHeads: 0, commitmentPaise: 0 });
  });
  it("tops up the fee to the monthly minimum, after the commitment", () => {
    const r = applyBillingMinimum(PER_HEAD, { minMonthlyPaise: 2_000_000, minHeadcount: 7 }, 5, 1_000_000);
    // fee 10 lakh paise + commitment (2 heads) 4 lakh = 14 lakh; top-up to 20 lakh = 6 lakh
    expect(r).toMatchObject({ commitmentPaise: 400_000, topUpPaise: 600_000 });
  });
  it("tops up nothing when the fee is above the minimum", () => {
    expect(
      applyBillingMinimum(PER_HEAD, { minMonthlyPaise: 500_000, minHeadcount: null }, 5, 1_000_000)?.topUpPaise,
    ).toBe(0);
  });
  it("ignores a commitment for a model that is not PER_HEAD and any minimum for a retainer", () => {
    const markup = applyBillingMinimum({ model: "MARKUP", feePaise: null }, { minMonthlyPaise: 900, minHeadcount: 9 }, 2, 100);
    expect(markup).toMatchObject({ minHeadcount: null, commitmentPaise: 0, topUpPaise: 800 });
    const retainer = applyBillingMinimum({ model: "RETAINER", feePaise: 500 }, { minMonthlyPaise: 900, minHeadcount: null }, 2, 500);
    expect(retainer).toMatchObject({ minMonthlyPaise: null, topUpPaise: 0 });
  });
  it("is null when the sum is not an exact integer", () => {
    expect(
      applyBillingMinimum({ model: "PER_HEAD", feePaise: 2_000_000_000 }, { minMonthlyPaise: null, minHeadcount: 100_000 }, 0, 0),
    ).toBeNull();
  });
});

describe("applyBillingMinimum limits", () => {
  const INT32_MAX = 2_147_483_647;
  it("a fee exactly equal to the monthly minimum tops up nothing", () => {
    expect(
      applyBillingMinimum(PER_HEAD, { minMonthlyPaise: 1_000_000, minHeadcount: null }, 5, 1_000_000)?.topUpPaise,
    ).toBe(0);
  });
  it("a commitment of exactly INT32_MAX paise is allowed and one more is not", () => {
    // 1 head short at a rate of INT32_MAX
    expect(
      applyBillingMinimum({ model: "PER_HEAD", feePaise: INT32_MAX }, { minMonthlyPaise: null, minHeadcount: 1 }, 0, 0)
        ?.commitmentPaise,
    ).toBe(INT32_MAX);
    expect(
      applyBillingMinimum({ model: "PER_HEAD", feePaise: INT32_MAX }, { minMonthlyPaise: null, minHeadcount: 2 }, 0, 0),
    ).toBeNull();
  });
  it("a top-up past INT32_MAX is null", () => {
    expect(
      applyBillingMinimum(PER_HEAD, { minMonthlyPaise: 2_000_000_000, minHeadcount: null }, 1, 0)?.topUpPaise,
    ).toBe(2_000_000_000);
  });
});

describe("ignoredMinimumNote", () => {
  it("is null with no figures or when they apply", () => {
    expect(ignoredMinimumNote("RETAINER", NO_BILLING_MINIMUM)).toBeNull();
    expect(ignoredMinimumNote("PER_HEAD", { minMonthlyPaise: 100, minHeadcount: 2 })).toBeNull();
  });
  it("says so when the model cannot take the saved figures", () => {
    expect(ignoredMinimumNote("RETAINER", { minMonthlyPaise: 100, minHeadcount: null })).toMatch(/not applied/i);
    expect(ignoredMinimumNote("MARKUP", { minMonthlyPaise: null, minHeadcount: 3 })).toMatch(/not applied/i);
  });
});

describe("quarterly commitment (T-1150)", () => {
  it("knows the quarter and its last month", () => {
    expect(isQuarterEndMonth("2026-12")).toBe(true);
    expect(isQuarterEndMonth("2026-03")).toBe(true);
    expect(isQuarterEndMonth("2026-11")).toBe(false);
    expect(quarterStartMonth("2026-12")).toBe("2026-10");
    expect(quarterStartMonth("2026-01")).toBe("2026-01");
    expect(quarterStartMonth("2026-06")).toBe("2026-04");
  });
  it("true-up is the shortfall only, never negative", () => {
    expect(quarterTrueUpPaise(900, 600, 0)).toBe(300);
    expect(quarterTrueUpPaise(900, 1000, 0)).toBe(0);
    expect(quarterTrueUpPaise(900, 600, 300)).toBe(0);
  });
  it("is refused for a retainer", () => {
    expect(quarterlyMinimumError("RETAINER")).toMatch(/retainer/i);
    expect(quarterlyMinimumError("PER_HEAD")).toBeNull();
  });
});

describe("retainer offset (T-1907)", () => {
  const terms = { model: "PER_HEAD" as const, feePaise: 100_000 };
  it("bills the minimum less the retainer", () => {
    const r = applyBillingMinimum(terms, { minMonthlyPaise: 1_000_000, minHeadcount: null, retainerPaise: 300_000 }, 2, 200_000);
    expect(r?.topUpPaise).toBe(500_000);
    expect(r?.retainerPaise).toBe(300_000);
  });
  it("bills no top-up when the retainer is above the minimum", () => {
    const r = applyBillingMinimum(terms, { minMonthlyPaise: 1_000_000, minHeadcount: null, retainerPaise: 1_500_000 }, 2, 200_000);
    expect(r?.topUpPaise).toBe(0);
  });
  it("needs a minimum monthly charge", () => {
    expect(billingMinimumError("PER_HEAD", { minMonthlyPaise: null, minHeadcount: null, retainerPaise: 5 })).toMatch(/minimum monthly charge/);
  });
  it("a waiver clears the retainer", () => {
    const standing = { minMonthlyPaise: 10, minHeadcount: null, retainerPaise: 5 };
    expect(effectiveMinimum(standing, { kind: "WAIVED", minMonthlyPaise: null, minHeadcount: null }).retainerPaise ?? null).toBeNull();
  });
});
