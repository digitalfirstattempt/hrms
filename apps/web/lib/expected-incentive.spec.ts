import { describe, expect, it } from "vitest";
import { expectedText, recruiterPayoutText } from "./expected-incentive";

describe("expectedText (T-2514)", () => {
  it.each([
    [20, "Due in 20 days"],
    [1, "Due in 1 day"],
    [0, "Due now"],
    [-3, "Due now"],
    [null, "Due now"],
  ])("words %s days to the due day as %s, never as overdue", (dueInDays, due) => {
    expect(expectedText({ state: "EXPECTED", amountPaise: 100_000, dueInDays })).toEqual({ amount: "Expected ₹1,000", due });
  });

  it("says what it waits for when there is no due day", () => {
    expect(expectedText({ state: "WAITS_FOR_CLIENT", amountPaise: 50, dueInDays: null })).toEqual({ amount: "Expected ₹0.50", due: "Once the client pays" });
    expect(expectedText({ state: "NO_FEE", amountPaise: null, dueInDays: null })).toEqual({ amount: "Expected", due: "Once the client fee is set" });
  });
});

describe("recruiterPayoutText (T-2514)", () => {
  const row = (over: Partial<Parameters<typeof recruiterPayoutText>[0]> = {}) => ({
    raisedPaise: null,
    expectedPaise: null,
    expectedDueInDays: null,
    expectedState: null,
    expectedWaitingPaise: null,
    inMonthlySlab: false,
    ...over,
  });
  const expected = { expectedPaise: 100_000, expectedDueInDays: 5, expectedState: "EXPECTED" as const };

  it("is a dash with no rule, and ₹0 only for a real incentive of zero", () => {
    expect(recruiterPayoutText(row())).toEqual({ text: "—", expectedDue: null, more: null });
    expect(recruiterPayoutText(row({ raisedPaise: 0 }))).toEqual({ text: "₹0", expectedDue: null, more: null });
  });

  it("shows the expected amount and due day, over the slab label", () => {
    expect(recruiterPayoutText(row({ ...expected, inMonthlySlab: true }))).toEqual({ text: "Expected ₹1,000", expectedDue: "Due in 5 days", more: null });
  });

  it("lets the slab label win over a fee not set, which says so on its own", () => {
    expect(recruiterPayoutText(row({ expectedState: "NO_FEE", inMonthlySlab: true })).text).toBe("In monthly slab");
    expect(recruiterPayoutText(row({ expectedState: "NO_FEE" }))).toEqual({ text: "Expected", expectedDue: "Once the client fee is set", more: null });
  });

  it("keeps a raised amount apart from what is still expected", () => {
    expect(recruiterPayoutText(row({ ...expected, raisedPaise: 20_000 }))).toEqual({ text: "₹200", expectedDue: null, more: "Expected ₹1,000 · Due in 5 days" });
  });

  it("says what waits for the client apart from the dated amount, with or without a raised one", () => {
    const both = { ...expected, expectedWaitingPaise: 50_000 };
    expect(recruiterPayoutText(row(both))).toEqual({ text: "Expected ₹1,000", expectedDue: "Due in 5 days", more: "plus expected ₹500 once the client pays" });
    expect(recruiterPayoutText(row({ ...both, raisedPaise: 20_000 }))).toEqual({
      text: "₹200",
      expectedDue: null,
      more: "Expected ₹1,000 · Due in 5 days · plus expected ₹500 once the client pays",
    });
  });

  it("says once that a payout which only waits for the client has no due day", () => {
    expect(recruiterPayoutText(row({ expectedPaise: 50_000, expectedState: "WAITS_FOR_CLIENT" }))).toEqual({ text: "Expected ₹500", expectedDue: "Once the client pays", more: null });
  });
});
