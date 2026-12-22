import { describe, expect, it, vi } from "vitest";
import { settlementPaymentNote } from "./deployment-details";

vi.mock("@/lib/api/client", () => ({ api: {} }));

describe("settlementPaymentNote (PE-6, T-2508)", () => {
  it("says when the bank paid the settlement", () => {
    expect(settlementPaymentNote({ paymentState: "PAID", paidOn: "2026-12-08" })).toBe("Paid on 8 Dec 2026.");
  });

  it("says where to record a payment not made yet, and when none is due", () => {
    expect(settlementPaymentNote({ paymentState: "UNPAID", paidOn: null })).toBe("Not paid yet. Record the payment in Payroll, on the Disbursement tab.");
    expect(settlementPaymentNote({ paymentState: "NOTHING_DUE", paidOn: null })).toBe("There is nothing to pay.");
  });
});
