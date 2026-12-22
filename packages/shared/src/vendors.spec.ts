import { describe, expect, it } from "vitest";
import {
  VENDOR_EARNINGS_BUCKETS,
  VENDOR_EARNINGS_BUCKET_LABEL,
  canApproveVendorPayouts,
  canHoldVendorPayouts,
  canWriteVendorPayouts,
  VENDOR_PAYOUT_APPROVAL_LABEL,
  VENDOR_PAYOUT_APPROVAL_STATES,
  VENDOR_PAYOUT_BUCKETS,
  VENDOR_PAYOUT_BUCKET_LABEL,
  VENDOR_AGREEMENT_EVENT_KINDS,
  VENDOR_AGREEMENT_READ_ROLES,
  VENDOR_AGREEMENT_WRITE_ROLES,
  VENDOR_PAYOUT_APPROVE_ROLES,
  canWriteVendorAgreement,
  VENDOR_PAYOUT_HOLD_ROLES,
  canWriteVendors,
  payoutOutstandingPaise,
  VENDOR_PAYOUT_EVENT_KINDS,
  VENDOR_PAYOUT_KIND_LABEL,
  VENDOR_PAYOUT_KINDS,
  VENDOR_PAYOUT_READ_ROLES,
  VENDOR_PAYOUT_STATUS_LABEL,
  VENDOR_PAYOUT_STATUSES,
  VENDOR_PAYOUT_WRITE_ROLES,
  VENDOR_EDIT_STATUSES,
  VENDOR_STATUS_LABEL,
  VENDOR_STATUSES,
  VENDOR_WRITE_ROLES,
} from "./vendors.js";

describe("vendors shared logic", () => {
  it("defines expected vendor statuses and labels", () => {
    expect(VENDOR_STATUSES).toEqual(["ACTIVE", "ON_HOLD", "INACTIVE", "SUSPENDED"]);
    expect(VENDOR_EDIT_STATUSES).toEqual(["ACTIVE", "ON_HOLD", "INACTIVE"]);
    expect(VENDOR_STATUS_LABEL.SUSPENDED).toBe("Suspended");
    expect(VENDOR_STATUS_LABEL.ACTIVE).toBe("Active");
  });

  it("checks canWriteVendors correctly for each role", () => {
    expect(canWriteVendors("BOSS")).toBe(true);
    expect(canWriteVendors("MANAGER")).toBe(true);
    expect(canWriteVendors("TL")).toBe(false);
    expect(canWriteVendors("RECRUITER")).toBe(false);
    expect(canWriteVendors("ACCOUNTS")).toBe(false);
  });

  it("defines the payout kinds, statuses and events with a label for each", () => {
    expect(VENDOR_PAYOUT_KINDS).toEqual(["PERCENT_OF_CTC", "FLAT"]);
    expect(VENDOR_PAYOUT_STATUSES).toEqual(["DUE", "PAID", "CANCELLED"]);
    expect(VENDOR_PAYOUT_EVENT_KINDS).toEqual(["CREATED", "PAID", "REVERSED", "CANCELLED", "DUE_MOVED", "PART_PAID", "PART_REVERSED", "ADJUSTED", "APPROVED", "APPROVAL_REVOKED", "HELD", "RELEASED", "LIABILITY_RECORDED", "LIABILITY_APPROVED", "LIABILITY_REJECTED", "CLAWBACK_RECOVERED", "REPRICED", "CLAWBACK_OFFSET"]);
    for (const kind of VENDOR_PAYOUT_KINDS) expect(VENDOR_PAYOUT_KIND_LABEL[kind]).toBeTruthy();
    // The stored status only says whether it is paid; Due and Overdue are the payout's standing (T-2507).
    expect(VENDOR_PAYOUT_STATUSES.map((s) => VENDOR_PAYOUT_STATUS_LABEL[s])).toEqual(["Unpaid", "Paid", "Cancelled"]);
  });

  it("lets the Owner and a Manager write agreement versions, and Accounts read them", () => {
    expect([...VENDOR_AGREEMENT_WRITE_ROLES]).toEqual(["BOSS", "MANAGER"]);
    expect([...VENDOR_AGREEMENT_READ_ROLES]).toEqual(["BOSS", "MANAGER", "ACCOUNTS"]);
    expect(canWriteVendorAgreement("MANAGER")).toBe(true);
    expect(canWriteVendorAgreement("ACCOUNTS")).toBe(false);
    expect(VENDOR_AGREEMENT_EVENT_KINDS).toEqual(["CREATED", "VOIDED"]);
  });

  it("lets the Owner and Accounts write payouts, and a Manager read them", () => {
    expect([...VENDOR_PAYOUT_WRITE_ROLES]).toEqual(["BOSS", "ACCOUNTS"]);
    expect([...VENDOR_PAYOUT_READ_ROLES]).toEqual(["BOSS", "MANAGER", "ACCOUNTS"]);
    expect(canWriteVendorPayouts("BOSS")).toBe(true);
    expect(canWriteVendorPayouts("ACCOUNTS")).toBe(true);
    expect(canWriteVendorPayouts("MANAGER")).toBe(false);
    expect(canWriteVendorPayouts("TL")).toBe(false);
    expect(canWriteVendorPayouts("RECRUITER")).toBe(false);
  });
});

describe("payoutOutstandingPaise", () => {
  it("is the amount plus adjustments less the payments in force", () => {
    expect(payoutOutstandingPaise({ amountPaise: 5_000_000, adjustmentPaise: -500_000, paidPaise: 1_000_000 })).toBe(3_500_000);
    expect(payoutOutstandingPaise({ amountPaise: 5_000_000, adjustmentPaise: 100_000, paidPaise: 5_100_000 })).toBe(0);
  });
});

describe("payout approval", () => {
  it("lists the six states with labels", () => {
    expect([...VENDOR_PAYOUT_APPROVAL_STATES]).toEqual(["PENDING", "ELIGIBLE", "APPROVED", "HELD", "PAID", "CANCELLED"]);
    for (const state of VENDOR_PAYOUT_APPROVAL_STATES) expect(VENDOR_PAYOUT_APPROVAL_LABEL[state]).toBeTruthy();
  });

  it("lists the four payout buckets with labels", () => {
    expect([...VENDOR_PAYOUT_BUCKETS]).toEqual(["PENDING_APPROVAL", "EXPECTED", "DUE", "OVERDUE", "HELD", "RELEASED"]);
    // Due and Overdue here go by the stored day (D-22311), so the label says so (T-2507).
    expect(VENDOR_PAYOUT_BUCKETS.map((b) => VENDOR_PAYOUT_BUCKET_LABEL[b])).toEqual(["Not approved yet", "Expected", "Due", "Overdue", "On hold", "Paid"]);
  });

  it("lets the Owner and a Manager approve, and Accounts hold but not approve", () => {
    expect([...VENDOR_PAYOUT_APPROVE_ROLES]).toEqual(["BOSS", "MANAGER"]);
    expect([...VENDOR_PAYOUT_HOLD_ROLES]).toEqual(["BOSS", "MANAGER", "ACCOUNTS"]);
    expect(canApproveVendorPayouts("MANAGER")).toBe(true);
    expect(canApproveVendorPayouts("ACCOUNTS")).toBe(false);
    expect(canHoldVendorPayouts("ACCOUNTS")).toBe(true);
    expect(canHoldVendorPayouts("TL")).toBe(false);
  });
});

describe("VENDOR_EARNINGS_BUCKETS (T-2412)", () => {
  it("lists the five earnings figures, each with a label", () => {
    expect([...VENDOR_EARNINGS_BUCKETS]).toEqual(["EXPECTED", "DUE", "OVERDUE", "HELD", "RECEIVED"]);
    expect(VENDOR_EARNINGS_BUCKETS.map((b) => VENDOR_EARNINGS_BUCKET_LABEL[b])).toEqual(["Expected", "Due", "Overdue", "Held", "Received"]);
  });
});
