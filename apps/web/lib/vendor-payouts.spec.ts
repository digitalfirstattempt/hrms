import type { VendorEarningsBucket, VendorPayoutWait } from "@fa/shared";
import { describe, expect, it } from "vitest";
import { dayCount, describeJobPayoutTerm, describePayoutDays, describePayoutTerms, PAYOUT_AWAITS_INVOICE, payoutDueText, payoutSplitText, describeReplacementDays, describeReplacementEnd, portalLiabilityText, replacementEligibleNote } from "./vendor-payouts";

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

describe("describeReplacementEnd", () => {
  it("words the day the replacement period ends, and is null with none", () => {
    expect(describeReplacementEnd("2027-03-03")).toBe("Replacement period ends 3 Mar 2027");
    expect(describeReplacementEnd(null)).toBeNull();
  });
});

describe("describeReplacementDays (T-2491)", () => {
  it("words the job's replacement days, singular for one day", () => {
    expect(describeReplacementDays(30)).toBe("Replacement period: 30 days after joining");
    expect(describeReplacementDays(1)).toBe("Replacement period: 1 day after joining");
    expect(describeReplacementDays(0)).toBe("Replacement period: 0 days after joining");
  });

  it("is null when the job has none or the API did not send them", () => {
    expect(describeReplacementDays(null)).toBeNull();
    expect(describeReplacementDays(undefined)).toBeNull();
  });
});

describe("portalLiabilityText", () => {
  const base = { reasonLabel: "Candidate dropped out", droppedOn: "2026-11-20", amountPaise: 4_888_889, heldBackPaise: 0, clawbackPaise: 0, clawbackOpenPaise: 0, recoveredOn: null };

  it("says the reason, the day and the amount", () => {
    const { headline } = portalLiabilityText({ ...base, heldBackPaise: 4_888_889 });
    expect(headline).toContain("Candidate dropped out");
    expect(headline).toContain("48,888.89");
  });

  it("says what was held back and what is still to refund", () => {
    expect(portalLiabilityText({ ...base, heldBackPaise: 1_000_000, clawbackPaise: 3_888_889, clawbackOpenPaise: 3_888_889 }).detail).toBe("₹10,000 held back from this payout · ₹38,888.89 to refund");
  });

  it("says a claw-back was refunded, and nothing when there is nothing to settle", () => {
    expect(portalLiabilityText({ ...base, clawbackPaise: 4_888_889, recoveredOn: "2026-12-01" }).detail).toBe("₹48,888.89 refunded on 1 Dec 2026");
    expect(portalLiabilityText({ ...base, amountPaise: 0 }).detail).toBeNull();
  });
});

describe("replacementEligibleNote (T-2439, D-22439)", () => {
  // A period ending 1 Feb 2027: the API's replacementOverFrom is 2 Feb.
  const overFrom = "2027-02-02";

  it("shows the first eligible day the day before the end and on the end day itself", () => {
    expect(replacementEligibleNote(overFrom, "2027-01-31")).toBe("Eligible from 2 Feb 2027 (replacement period)");
    expect(replacementEligibleNote(overFrom, "2027-02-01")).toBe("Eligible from 2 Feb 2027 (replacement period)");
  });

  it("is null from the day after the end, and later", () => {
    expect(replacementEligibleNote(overFrom, "2027-02-02")).toBeNull();
    expect(replacementEligibleNote(overFrom, "2027-03-01")).toBeNull();
  });

  it("is null when no replacement period is agreed", () => {
    expect(replacementEligibleNote(null, "2027-01-31")).toBeNull();
  });
});

describe("describeJobPayoutTerm (T-2412c)", () => {
  const none = { amountPaise: null, basisPoints: null, slabs: null };

  it("words a flat term per joining", () => {
    expect(describeJobPayoutTerm({ ...none, kind: "FLAT_PER_JOINING", amountPaise: 1_234_567 })).toEqual(["₹12,345.67 per joining"]);
    expect(describeJobPayoutTerm({ ...none, kind: "FLAT_PER_JOINING", amountPaise: 2 ** 31 - 1 })).toEqual(["₹2,14,74,836.47 per joining"]);
  });

  it("words a percent term as a share of the fee received", () => {
    expect(describeJobPayoutTerm({ ...none, kind: "PERCENT_OF_REVENUE", basisPoints: 850 })).toEqual(["8.5% of the fee received"]);
    expect(describeJobPayoutTerm({ ...none, kind: "PERCENT_OF_REVENUE", basisPoints: 1 })).toEqual(["0.01% of the fee received"]);
    expect(describeJobPayoutTerm({ ...none, kind: "PERCENT_OF_REVENUE", basisPoints: 10_000 })).toEqual(["100% of the fee received"]);
  });

  it("words each slab tier, lowest first, with one joining in the singular", () => {
    const slabs = [
      { fromJoinings: 5, amountPaise: 200_000 },
      { fromJoinings: 1, amountPaise: 100_000 },
    ];
    expect(describeJobPayoutTerm({ ...none, kind: "CLOSURE_SLAB", slabs })).toEqual(["From 1 joining: ₹1,000 each", "From 5 joinings: ₹2,000 each"]);
    // The API's order is left as it was.
    expect(slabs[0]?.fromJoinings).toBe(5);
  });

  it("is empty when the field of its kind is missing", () => {
    expect(describeJobPayoutTerm({ ...none, kind: "FLAT_PER_JOINING" })).toEqual([]);
    expect(describeJobPayoutTerm({ ...none, kind: "PERCENT_OF_REVENUE" })).toEqual([]);
    expect(describeJobPayoutTerm({ ...none, kind: "CLOSURE_SLAB" })).toEqual([]);
    expect(describeJobPayoutTerm({ ...none, kind: "CLOSURE_SLAB", slabs: [] })).toEqual([]);
  });
});

describe("payoutDueText (T-2412)", () => {
  it("words the day by the row's bucket", () => {
    const text = (bucket: VendorEarningsBucket | null, payableOn: string | null = null, waitsFor: VendorPayoutWait | null = null) => payoutDueText({ bucket, payableOn, waitsFor, dueOn: "2026-12-03" });
    // The payable day is the API's: 7 days after the client's receipt, not the stored day (T-2507).
    expect(text("OVERDUE", "2026-12-10")).toBe("Due since 10 Dec 2026");
    expect(text("DUE", "2026-12-20")).toBe("Due 20 Dec 2026");
    expect(text("EXPECTED", null, "CLIENT")).toBe("Once the client pays · By terms: 3 Dec 2026");
    expect(text("HELD")).toBe("On hold, not due yet");
    expect(text("RECEIVED")).toBe("Nothing left to pay");
    expect(text(null)).toBe("No payment due");
  });
});

describe("an Expected payout says what it waits for (T-2508)", () => {
  const text = (waitsFor: VendorPayoutWait, payableOn: string | null = null) => payoutDueText({ bucket: "EXPECTED", payableOn, waitsFor, dueOn: "2026-12-03" });

  it("gives the day it falls due while the replacement period runs", () => {
    expect(text("REPLACEMENT_PERIOD", "2027-02-02")).toBe("Due 2 Feb 2027, after the replacement period");
  });

  it("gives no day while it is under review, and never says why", () => {
    expect(text("REVIEW")).toBe("Once its review is done · By terms: 3 Dec 2026");
  });
});

describe("payoutSplitText (T-2508)", () => {
  it("shows both parts of a payout the client paid for in part", () => {
    expect(payoutSplitText({ payablePaise: 500_000, expectedPaise: 250_000 })).toBe("₹5,000 due now · ₹2,500 once the client pays");
  });

  it("is null when all of it stands at one place, or the caller got no amounts", () => {
    expect(payoutSplitText({ payablePaise: 500_000, expectedPaise: 0 })).toBeNull();
    expect(payoutSplitText({ payablePaise: 0, expectedPaise: 500_000 })).toBeNull();
    expect(payoutSplitText({ payablePaise: null, expectedPaise: null })).toBeNull();
  });
});

describe("dayCount and PAYOUT_AWAITS_INVOICE (T-2561)", () => {
  it("counts days, 0 and 1 too", () => {
    expect([0, 1, 60].map(dayCount)).toEqual(["0 days", "1 day", "60 days"]);
  });

  it("names no percent and no fee", () => {
    expect(PAYOUT_AWAITS_INVOICE).toBe("Amount set once the client is invoiced");
    expect(PAYOUT_AWAITS_INVOICE).not.toMatch(/%|fee|₹/i);
  });
});
