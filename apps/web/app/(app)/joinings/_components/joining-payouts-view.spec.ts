import { describe, expect, it } from "vitest";
import { formatPaise } from "@/lib/money";
import { clientFeeView, incentiveStateLabel, incentiveStatusLabel, payoutLines, vendorPayoutView, type JoiningPayouts } from "./joining-payouts-view";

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
  it("says Not raised yet until an incentive is raised", () => {
    expect(incentiveStateLabel({ incentiveState: "NOT_RAISED" })).toBe("Not raised yet");
    expect(incentiveStateLabel({ incentiveState: "RAISED" })).toBeNull();
  });

  it("labels each status and marks a held one", () => {
    expect(incentiveStatusLabel({ status: "PENDING", held: false })).toBe("Pending approval");
    expect(incentiveStatusLabel({ status: "APPROVED", held: false })).toBe("Approved");
    expect(incentiveStatusLabel({ status: "PAID", held: false })).toBe("Paid");
    expect(incentiveStatusLabel({ status: "APPROVED", held: true })).toBe("Approved, held");
  });
});

describe("payoutLines (T-2366)", () => {
  const base: JoiningPayouts = { joiningId: "j", incentiveState: "RAISED", incentives: [] };

  it("shows no fee or vendor line when the API left the keys out (a Recruiter or TL)", () => {
    expect(payoutLines(base)).toEqual({ clientFee: false, vendorPayout: false });
  });

  it("shows the vendor line for a null payout, as the key is present", () => {
    expect(
      payoutLines({ ...base, clientFee: { amountPaise: null, basis: null, missing: null, fromSnapshot: false }, vendorPayout: null }),
    ).toEqual({ clientFee: true, vendorPayout: true });
  });
});
