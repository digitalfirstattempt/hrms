import { describe, expect, it } from "vitest";
import { formatBusinessDate } from "@/lib/datetime";
import { formatPaise } from "@/lib/money";
import { clientFeeView, incentiveLines, incentiveStatusLabel, payoutLines, vendorPayoutView, type JoiningPayouts } from "./joining-payouts-view";

const PAYOUT = {
  id: "vp",
  status: "DUE" as const,
  amountPaise: 1_000_000,
  outstandingPaise: 700_000,
  dueOn: "2026-12-31",
  vendor: { id: "v", name: "Deepa Vendors" },
};

describe("clientFeeView (T-2366)", () => {
  it("formats the fee from paise and names its basis and the rate snapshot", () => {
    expect(clientFeeView({ amountPaise: 12_000_000, basis: "JD_PERCENT", missing: null, fromSnapshot: true })).toEqual({
      amount: formatPaise(12_000_000),
      detail: "JD percent, rate at joining",
    });
    expect(clientFeeView({ amountPaise: 5_000_000, basis: "CLIENT", missing: null, fromSnapshot: false }).detail).toBe("Client fee, current rate");
  });

  it("a billed fee says As invoiced and names no rate (T-2522)", () => {
    expect(clientFeeView({ amountPaise: 4_000_000, basis: "INVOICE", missing: null, fromSnapshot: false })).toEqual({
      amount: formatPaise(4_000_000),
      detail: "As invoiced",
    });
  });

  it("a zero fee still shows as an amount", () => {
    expect(clientFeeView({ amountPaise: 0, basis: "CLIENT", missing: null, fromSnapshot: false }).amount).toBe(formatPaise(0));
  });

  it("a fee with no amount is never shown as zero: it says why", () => {
    expect(clientFeeView({ amountPaise: null, basis: null, missing: "OFFERED_CTC", fromSnapshot: false })).toEqual({
      amount: "Not priced yet",
      detail: "Needs the offered CTC",
    });
    expect(clientFeeView({ amountPaise: null, basis: null, missing: "MONTHLY_TAKE_HOME", fromSnapshot: false }).detail).toBe("Needs the monthly take-home");
    expect(clientFeeView({ amountPaise: null, basis: null, missing: null, fromSnapshot: false }).detail).toBe("No fee on the JD or client");
  });
});

describe("vendorPayoutView (T-2366)", () => {
  it("shows the owed amount, the vendor and what is left to pay", () => {
    expect(vendorPayoutView(PAYOUT, true)).toEqual({
      amount: formatPaise(1_000_000),
      detail: `Deepa Vendors · Unpaid, ${formatPaise(700_000)} to pay`,
    });
  });

  it("a paid or cancelled payout shows only its status", () => {
    expect(vendorPayoutView({ ...PAYOUT, status: "PAID", outstandingPaise: 0 }, true).detail).toBe("Deepa Vendors · Paid");
    expect(vendorPayoutView({ ...PAYOUT, status: "CANCELLED", outstandingPaise: 0 }, true).detail).toBe("Deepa Vendors · Cancelled");
  });

  it("no payout reads No vendor for own sourcing, else No payout yet", () => {
    expect(vendorPayoutView(null, false).amount).toBe("No vendor");
    expect(vendorPayoutView(null, true).amount).toBe("No payout yet");
  });
});

describe("incentive labels (T-2366)", () => {
  it("labels each status and marks a held one", () => {
    expect(incentiveStatusLabel({ status: "PENDING", held: false })).toBe("Pending approval");
    expect(incentiveStatusLabel({ status: "APPROVED", held: false })).toBe("Approved");
    expect(incentiveStatusLabel({ status: "PAID", held: false })).toBe("Paid");
    expect(incentiveStatusLabel({ status: "APPROVED", held: true })).toBe("Approved, held");
  });
});

describe("incentiveLines (T-2514a)", () => {
  const recipient = { id: "u", name: "Deepa", role: "RECRUITER" as const };
  const raised = { id: "i", status: "PENDING" as const, amountPaise: 50_000, dueOn: "2026-12-26", ruleName: "Per joining", recipient, held: false };
  const expected = { recipient, ruleName: "Per joining", state: "EXPECTED" as const, amountPaise: 100_000, dueOn: "2027-01-05", dueInDays: 20 };
  const noFee = { ...expected, state: "NO_FEE" as const, amountPaise: null, dueOn: null, dueInDays: null };
  const text = (over: Partial<Parameters<typeof incentiveLines>[0]>) =>
    incentiveLines({ incentives: [], expected: [], inMonthlySlab: false, ...over }).map((l) => [l.amount, l.detail]);

  it("shows the expected amount with its due day before anything is raised", () => {
    expect(text({ expected: [expected] })).toEqual([[`Expected ${formatPaise(100_000)}`, `Deepa · Due in 20 days (${formatBusinessDate("2027-01-05")})`]]);
  });

  it("keeps raised and expected apart, raised first", () => {
    expect(text({ incentives: [raised], expected: [expected] }).map(([amount]) => amount)).toEqual([formatPaise(50_000), `Expected ${formatPaise(100_000)}`]);
    expect(text({ incentives: [raised] })).toEqual([[formatPaise(50_000), `Deepa · Pending approval · due ${formatBusinessDate("2026-12-26")}`]]);
  });

  it("gives no day to one that waits for the client or for a fee", () => {
    expect(text({ expected: [{ ...expected, state: "WAITS_FOR_CLIENT", dueOn: null, dueInDays: null }] })[0]?.[1]).toBe("Deepa · Once the client pays");
    expect(text({ expected: [noFee] })).toEqual([["Expected", "Deepa · Once the client fee is set"]]);
  });

  it("says In monthly slab only when nothing has an amount", () => {
    expect(text({ inMonthlySlab: true })[0]?.[0]).toBe("In monthly slab");
    expect(text({ inMonthlySlab: true, expected: [noFee] })).toHaveLength(1);
    expect(text({ inMonthlySlab: true, expected: [expected] })[0]?.[0]).toBe(`Expected ${formatPaise(100_000)}`);
    expect(text({ inMonthlySlab: true, incentives: [raised] })).toHaveLength(1);
  });

  it("says Not raised yet with nothing raised or expected", () => {
    expect(text({})).toEqual([["Not raised yet", null]]);
  });
});

describe("payoutLines (T-2366)", () => {
  const base: JoiningPayouts = { joiningId: "j", incentiveState: "RAISED", incentives: [], expected: [], inMonthlySlab: false };

  it("shows no fee or vendor line when the API left the keys out (a Recruiter or TL)", () => {
    expect(payoutLines(base)).toEqual({ clientFee: false, vendorPayout: false });
  });

  it("shows the vendor line for a null payout, as the key is present", () => {
    expect(
      payoutLines({ ...base, clientFee: { amountPaise: null, basis: null, missing: null, fromSnapshot: false }, vendorPayout: null }),
    ).toEqual({ clientFee: true, vendorPayout: true });
  });
});
