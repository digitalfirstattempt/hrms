import { describe, expect, it } from "vitest";
import { describePayoutDays, describePayoutTerms } from "./vendor-payouts";

describe("describePayoutDays", () => {
  it("says when a payout falls due", () => {
    expect(describePayoutDays(0)).toBe("due on the joining day");
    expect(describePayoutDays(1)).toBe("due 1 day after joining");
    expect(describePayoutDays(30)).toBe("due 30 days after joining");
  });
});

describe("describePayoutTerms", () => {
  it("words a percent payout and a flat payout", () => {
    expect(describePayoutTerms({ kind: "PERCENT_OF_CTC", basisPoints: 833, flatPaise: null, days: 30 })).toBe("8.33% of CTC, due 30 days after joining");
    expect(describePayoutTerms({ kind: "PERCENT_OF_CTC", basisPoints: 1000, flatPaise: null, days: 1 })).toBe("10% of CTC, due 1 day after joining");
    expect(describePayoutTerms({ kind: "FLAT", basisPoints: null, flatPaise: 500_000, days: 0 })).toBe("₹5,000 flat, due on the joining day");
  });

  it("is null when no terms are agreed, and leaves the days out when they are not known", () => {
    expect(describePayoutTerms({ kind: null, basisPoints: null, flatPaise: null, days: null })).toBeNull();
    expect(describePayoutTerms({ kind: "FLAT", basisPoints: null, flatPaise: null, days: 5 })).toBeNull();
    expect(describePayoutTerms({ kind: "FLAT", basisPoints: null, flatPaise: 100_000, days: null })).toBe("₹1,000 flat");
  });
});
