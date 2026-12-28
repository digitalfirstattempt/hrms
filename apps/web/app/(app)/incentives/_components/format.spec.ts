import { describe, expect, it } from "vitest";
import { describeIncentive, describeRule, incentiveDueText, incentivePaidText } from "./format";

describe("describeRule", () => {
  it("names a flat amount, a share and the slab tiers", () => {
    expect(describeRule({ kind: "PER_JOINING", amountPaise: 500_000, basisPoints: null, slabs: [] })).toBe("₹5,000 per joining");
    expect(describeRule({ kind: "PERCENT_OF_FEE", amountPaise: null, basisPoints: 1250, slabs: [] })).toBe("12.5% of the fee");
    expect(describeRule({ kind: "PERCENT_OF_FEE", amountPaise: null, basisPoints: 1250, slabs: [], onReceipts: true })).toBe("12.5% of the fee received");
    expect(
      describeRule({
        kind: "SLAB",
        amountPaise: null,
        basisPoints: null,
        slabs: [
          { fromJoinings: 3, amountPaise: 150_000 },
          { fromJoinings: 5, amountPaise: 200_000 },
        ],
      }),
    ).toBe("3+ joinings a month: ₹1,500 each · 5+: ₹2,000 each");
  });
});

describe("describeIncentive", () => {
  it("shows how each kind was worked out", () => {
    expect(describeIncentive({ kind: "PER_JOINING", basisPoints: null, ratePaise: 500_000, feePaise: null, joiningCount: null })).toBe("₹5,000 per joining");
    expect(describeIncentive({ kind: "SLAB", basisPoints: null, ratePaise: 200_000, feePaise: null, joiningCount: 4, topUpSeq: 0 })).toBe("4 joinings × ₹2,000");
    expect(describeIncentive({ kind: "SLAB", basisPoints: null, ratePaise: 200_000, feePaise: null, joiningCount: 4, topUpSeq: 1 })).toBe("Top-up to 4 joinings × ₹2,000");
    expect(describeIncentive({ kind: "PER_JOINING", basisPoints: null, ratePaise: 200_000, feePaise: null, joiningCount: null, topUpSeq: 2 })).toBe("Top-up to ₹2,000 per joining");
    expect(describeIncentive({ kind: "PERCENT_OF_FEE", basisPoints: 1000, ratePaise: null, feePaise: 5_000_000, joiningCount: null })).toBe("10% of ₹50,000");
    expect(describeIncentive({ kind: "PERCENT_OF_FEE", basisPoints: 1000, ratePaise: null, feePaise: null, joiningCount: null })).toBe("10% of the fee");
    expect(describeIncentive({ kind: "SLAB", basisPoints: null, ratePaise: 150_000, feePaise: null, joiningCount: 3 })).toBe("3 joinings × ₹1,500");
  });
});

describe("incentiveDueText (T-2563)", () => {
  it.each([
    ["EXPECTED", "Once the client pays", "By terms: 3 Dec 2026"],
    ["HELD", "On hold", "By terms: 3 Dec 2026"],
    ["DUE", "3 Dec 2026", null],
    ["OVERDUE", "3 Dec 2026", null],
    ["RECEIVED", "3 Dec 2026", null],
    [null, "3 Dec 2026", null],
  ] as const)("%s reads %s", (payoutBucket, due, terms) => {
    expect(incentiveDueText({ payoutBucket, dueOn: "2026-12-03" })).toEqual({ due, terms });
  });
});

describe("incentivePaidText (T-2563)", () => {
  const byHand = { payslip: null, paidOn: null, method: null, reference: null };
  const onPayslip = (state: "PENDING" | "PART_PAID" | "PAID", paidOn: string | null) => incentivePaidText({ ...byHand, payslip: { id: "p", code: 4, state, paidOn } });

  it("names the bank day of a payslip paid out in full", () => {
    expect(onPayslip("PAID", "2026-12-01")).toBe("On payslip PAY-0004 · paid on 1 Dec 2026");
  });

  it("says so when the payslip is not paid out, or only in part, and names no day", () => {
    expect(onPayslip("PENDING", null)).toBe("On payslip PAY-0004 · not paid out yet");
    expect(onPayslip("PART_PAID", null)).toBe("On payslip PAY-0004 · only part paid out so far");
  });

  it("names no day for a payslip with nothing to pay out", () => {
    expect(onPayslip("PAID", null)).toBe("On payslip PAY-0004");
  });

  it("keeps the day, method and reference of a hand payment", () => {
    expect(incentivePaidText({ ...byHand, paidOn: "2026-12-01", method: "UPI", reference: "REF1" })).toBe("1 Dec 2026 · UPI · REF1");
    expect(incentivePaidText({ ...byHand, paidOn: "2026-12-01", method: "UPI" })).toBe("1 Dec 2026 · UPI");
  });
});
