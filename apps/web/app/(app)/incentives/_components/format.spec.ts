import { describe, expect, it } from "vitest";
import { describeRule, incentivePaidText } from "./format";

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
