import { describe, expect, it } from "vitest";
import { vendorLineupCells } from "./my-lineups";
import type { VendorLineupRow } from "./queries";

const row = (over: Partial<VendorLineupRow> = {}): VendorLineupRow => ({
  id: "sub-1",
  candidateId: "cand-1",
  name: "Deepa",
  phone: "9876543210",
  currentLocation: null,
  interviewAt: null,
  job: null,
  stage: "SELECTED",
  stageLabel: "Selected",
  postInterviewStatus: null,
  joiningDate: null,
  vendorRemark: null,
  managerRemark: null,
  payoutPaise: null,
  paymentDays: null,
  ...over,
});

describe("vendorLineupCells (T-2471)", () => {
  it("shows dashes for missing values and the stage when there is no outcome", () => {
    expect(vendorLineupCells(row(), true)).toEqual({
      location: "—",
      job: "—",
      outcome: "Selected",
      joiningDate: "—",
      vendorRemark: "—",
      managerRemark: "—",
      payout: "—",
      paymentDays: "—",
    });
  });

  it("formats the job, outcome, DOJ, payout and days", () => {
    const cells = vendorLineupCells(
      row({
        job: { title: "Telecaller", code: 12, clientName: null },
        postInterviewStatus: "HR_SELECT",
        joiningDate: "2026-12-15",
        payoutPaise: 1000000,
        paymentDays: 60,
        currentLocation: "Pune",
      }),
      true,
    );
    expect(cells).toMatchObject({
      job: "Confidential client · REQ-0012 Telecaller",
      outcome: "HR select",
      joiningDate: "15 Dec 2026",
      payout: "₹10,000",
      paymentDays: "60 days",
      location: "Pune",
    });
    expect(vendorLineupCells(row({ paymentDays: 0, payoutPaise: 0 }), true)).toMatchObject({ payout: "₹0", paymentDays: "0 days" });
    expect(vendorLineupCells(row({ paymentDays: 1 }), true).paymentDays).toBe("1 day");
  });

  it("shows the vendor's own remark (T-2480)", () => {
    expect(vendorLineupCells(row({ vendorRemark: "DOJ confirmed" }), true).vendorRemark).toBe("DOJ confirmed");
    expect(vendorLineupCells(row({ vendorRemark: "  " }), true).vendorRemark).toBe("—");
  });

  it("gives a recruiter seat no payout or payment days", () => {
    const cells = vendorLineupCells(row({ payoutPaise: 5, paymentDays: 30 }), false);
    expect(cells.payout).toBeNull();
    expect(cells.paymentDays).toBeNull();
  });
});
