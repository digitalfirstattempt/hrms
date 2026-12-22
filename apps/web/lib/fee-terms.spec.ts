import { describe, expect, it } from "vitest";
import { billingFeeText, milestoneText, slabText, type BillingTerms } from "./fee-terms";

const terms = (over: Partial<BillingTerms>): BillingTerms => ({
  model: "FLAT", feePaise: null, feeBasisPoints: null, minFeePaise: null, feeBase: null, slabs: [], milestones: [], feeCtcBasis: null, agreement: null, ...over,
});

describe("billingFeeText (T-2507)", () => {
  it.each<[Partial<BillingTerms>, string | null]>([
    [{ model: "FLAT", feePaise: 5000000 }, "₹50,000 per placement"],
    [{ model: "FLAT" }, null],
    [{ model: "PERCENT_OF_CTC", feeBasisPoints: 833 }, "8.33% of annual CTC"],
    [{ model: "PERCENT_OF_CTC", feeBasisPoints: 1000, feeCtcBasis: "MONTHLY_CTC" }, "10% of monthly CTC"],
    [{ model: "PERCENT_OF_CTC", feeBasisPoints: 1000, feeCtcBasis: "TAKE_HOME" }, "10% of monthly take-home"],
    [{ model: "SLAB", feeCtcBasis: "MONTHLY_CTC" }, "Slabs by annual CTC"],
    [{ model: "MILESTONE", feePaise: 5000000 }, "₹50,000 in instalments"],
    [{ model: "PER_HEAD", feePaise: 150000 }, "₹1,500 per head, per month"],
    [{ model: "RETAINER", feePaise: 5000000 }, "₹50,000 a month, whatever the head count"],
    [{ model: "MARKUP", feeBasisPoints: 800, feeBase: null }, null],
  ])("%j reads %s", (over, text) => {
    expect(billingFeeText(terms(over))).toBe(text);
  });

  it("takes the percentage on the job's own basis when it has one", () => {
    expect(billingFeeText(terms({ model: "PERCENT_OF_CTC", feeBasisPoints: 1000, feeCtcBasis: "TAKE_HOME" }), "ANNUAL_CTC")).toBe("10% of annual CTC");
  });
});

describe("slabText and milestoneText", () => {
  it("writes a percent band, a flat last band and an instalment", () => {
    expect(slabText({ upToCtcPaise: 50000000, flatPaise: null, basisPoints: 800 })).toBe("Up to ₹5,00,000: 8% of annual CTC");
    expect(slabText({ upToCtcPaise: null, flatPaise: 6000000, basisPoints: null })).toBe("Above that: ₹60,000");
    expect(milestoneText({ label: "After trial", afterDays: 30, shareBasisPoints: 5000 })).toBe("After trial: 50%, 30 days after joining");
  });
});
