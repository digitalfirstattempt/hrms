import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { vendorLineupCells } from "./my-lineups";
import type { VendorLineupRow } from "./queries";

// A date of another year prints its year (T-2508), so these 2026 dates need a 2026 clock.
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-01T06:00:00Z"));
});
afterEach(() => {
  vi.useRealTimers();
});

const row = (over: Partial<VendorLineupRow> = {}): VendorLineupRow => ({
  id: "sub-1",
  candidateId: "cand-1",
  name: "Deepa",
  phone: "9876543210",
  currentLocation: null,
  lineupDate: null,
  interviewAt: null,
  interviewTimeSet: true,
  job: null,
  stage: "SELECTED",
  stageLabel: "Selected",
  status: null,
  postInterviewStatus: null,
  droppedAs: null,
  joiningDate: null,
  employeeCode: null,
  lastWorkingDay: null,
  replacement: false,
  vendorRemark: null,
  managerRemark: null,
  reference: "Deepa Staffing",
  payoutAwaitsInvoice: false,
  payoutPaise: null,
  payoutBucket: null,
  payoutPayablePaise: null,
  payoutExpectedPaise: null,
  payoutWaitsFor: null,
  dueOn: null,
  dueInDays: null,
  paymentDays: null,
  ...over,
});

describe("vendorLineupCells (T-2471)", () => {
  it("shows dashes for missing values and the stage when there is no outcome", () => {
    expect(vendorLineupCells(row(), true)).toEqual({
      date: "—",
      interview: "—",
      location: "—",
      job: "—",
      outcome: "Selected",
      joiningDate: "—",
      employeeCode: "—",
      lastWorkingDay: "—",
      replacement: null,
      vendorRemark: "—",
      managerRemark: "—",
      reference: "Deepa Staffing",
      payout: "—",
      due: null,
      split: null,
      paymentDays: "—",
    });
  });

  it("shows its own candidate's Emp ID and LWD, a dash when blank (T-2496)", () => {
    expect(vendorLineupCells(row({ employeeCode: "EMP-42", lastWorkingDay: "2027-01-31" }), false)).toMatchObject({
      employeeCode: "EMP-42",
      lastWorkingDay: "31 Jan 2027",
    });
    expect(vendorLineupCells(row({ employeeCode: "  " }), true).employeeCode).toBe("—");
  });

  it("gives the main login its payout's due day and a seat none (T-2496)", () => {
    expect(vendorLineupCells(row({ dueOn: "2026-12-26", dueInDays: 10 }), true).due).toBe("Due in 10 days");
    expect(vendorLineupCells(row({ dueOn: "2026-12-16", dueInDays: 0 }), true).due).toBe("Due today");
    expect(vendorLineupCells(row({ dueOn: "2026-12-13", dueInDays: -3 }), true).due).toBe("Overdue by 3 days");
    expect(vendorLineupCells(row({ dueOn: "2026-12-26", dueInDays: 10 }), false).due).toBeNull();
  });

  it("says why a payout has no due day yet, as on the Payouts page (T-2507)", () => {
    expect(vendorLineupCells(row({ payoutPaise: 5, payoutBucket: "EXPECTED" }), true).due).toBe("Once the client pays");
    expect(vendorLineupCells(row({ payoutPaise: 5, payoutBucket: "HELD" }), true).due).toBe("On hold");
    expect(vendorLineupCells(row({ payoutPaise: 5, payoutBucket: "RECEIVED" }), true).due).toBeNull();
    expect(vendorLineupCells(row({ payoutBucket: "EXPECTED" }), false).due).toBeNull();
  });

  it("names the day a payout inside its replacement period falls due, never a countdown (T-2508)", () => {
    const inside = row({ payoutPaise: 5, payoutBucket: "EXPECTED", payoutWaitsFor: "REPLACEMENT_PERIOD", dueOn: "2027-02-02", dueInDays: 48 });
    expect(vendorLineupCells(inside, true).due).toBe("Due 2 Feb 2027, after the replacement period");
    expect(vendorLineupCells({ ...inside, payoutWaitsFor: "REVIEW", dueOn: null, dueInDays: null }, true).due).toBe("Once its review is done");
  });

  it("splits a payout the client paid for in part, for the main login only (T-2508)", () => {
    const part = row({ payoutPaise: 750_000, payoutBucket: "DUE", payoutPayablePaise: 500_000, payoutExpectedPaise: 250_000 });
    expect(vendorLineupCells(part, true).split).toBe("₹5,000 due now · ₹2,500 once the client pays");
    expect(vendorLineupCells(part, false).split).toBeNull();
  });

  it("labels a replaced joining Replacement for the main login and a seat (D-22496)", () => {
    expect(vendorLineupCells(row({ replacement: true }), true).replacement).toBe("Replacement");
    expect(vendorLineupCells(row({ replacement: true }), false).replacement).toBe("Replacement");
    expect(vendorLineupCells(row({ replacement: false }), true).replacement).toBeNull();
  });

  it("formats the job, outcome, DOJ, payout and days", () => {
    const cells = vendorLineupCells(
      row({
        job: { title: "Telecaller", code: 12, clientName: null },
        stage: "INTERVIEW_COMPLETED",
        stageLabel: "Interview completed",
        postInterviewStatus: "HR_SELECT",
        joiningDate: "2026-12-15",
        payoutPaise: 1000000,
        paymentDays: 60,
        currentLocation: "Pune",
      }),
      true,
    );
    expect(cells).toMatchObject({
      job: "Confidential Client · REQ-0012 Telecaller",
      outcome: "HR select",
      joiningDate: "15 Dec 2026",
      payout: "₹10,000",
      paymentDays: "60 days",
      location: "Pune",
    });
    expect(vendorLineupCells(row({ paymentDays: 0, payoutPaise: 0 }), true)).toMatchObject({ payout: "₹0", paymentDays: "0 days" });
    expect(vendorLineupCells(row({ paymentDays: 1 }), true).paymentDays).toBe("1 day");
  });

  it("shows the interview time separate from the Date (T-2484, T-2496)", () => {
    const cells = vendorLineupCells(row({ interviewAt: "2026-11-20T05:00:00.000Z" }), true);
    expect(cells.interview).toBe("20 Nov, 10:30 am");
    expect(cells.date).toBe("—");
  });

  it("shows the row's Date as a business day, for a seat too (T-2496, D-22496)", () => {
    expect(vendorLineupCells(row({ lineupDate: "2026-12-13" }), true).date).toBe("13 Dec 2026");
    expect(vendorLineupCells(row({ lineupDate: "2026-12-13" }), false).date).toBe("13 Dec 2026");
  });

  it("names a dropped row by the API's one word for how it ended, over any earlier outcome (T-2484, T-2507)", () => {
    const outcome = (droppedAs: VendorLineupRow["droppedAs"], postInterviewStatus: VendorLineupRow["postInterviewStatus"]) =>
      vendorLineupCells(row({ stage: "DROPPED", stageLabel: "Dropped", droppedAs, postInterviewStatus }), true).outcome;
    expect(outcome("NOT_INTERESTED", "REJECTED")).toBe("Not interested");
    expect(outcome("REJECTED", null)).toBe("Rejected");
    expect(outcome("DROPPED", "SELECTED")).toBe("Dropped");
  });

  it.each([
    ["JOINED", "Joined", "SELECTED", "Joined"],
    ["JOINED", "Joined", "REJECTED", "Joined"],
    ["SELECTED", "Selected", "REJECTED", "Selected"],
    ["SELECTED", "Selected", "HR_SELECT", "Selected"],
    ["INTERVIEW_COMPLETED", "Interview completed", "REJECTED", "Rejected"],
  ] as const)("reads what the candidate is now (T-2515): %s after %s, outcome %s", (stage, stageLabel, postInterviewStatus, text) => {
    expect(vendorLineupCells(row({ stage, stageLabel, postInterviewStatus }), false).outcome).toBe(text);
  });

  it("shows the vendor's own remark (T-2480)", () => {
    expect(vendorLineupCells(row({ vendorRemark: "DOJ confirmed" }), true).vendorRemark).toBe("DOJ confirmed");
    expect(vendorLineupCells(row({ vendorRemark: "  " }), true).vendorRemark).toBe("—");
  });

  it("names the reference for the main login and a seat (T-2561)", () => {
    expect(vendorLineupCells(row({ reference: "Deepa Seat" }), true).reference).toBe("Deepa Seat");
    expect(vendorLineupCells(row({ reference: "Deepa Seat" }), false).reference).toBe("Deepa Seat");
  });

  it("says the amount waits for the invoice instead of a dash, for the main login only (T-2561)", () => {
    expect(vendorLineupCells(row({ payoutAwaitsInvoice: true }), true)).toMatchObject({ payout: "Amount set once the client is invoiced", due: null, split: null });
    expect(vendorLineupCells(row({ payoutAwaitsInvoice: false }), true).payout).toBe("—");
    expect(vendorLineupCells(row({ payoutAwaitsInvoice: true }), false).payout).toBeNull();
    // An amount always wins, ₹0 too.
    expect(vendorLineupCells(row({ payoutAwaitsInvoice: true, payoutPaise: 0 }), true).payout).toBe("₹0");
  });

  it("gives a recruiter seat no payout or payment days", () => {
    const cells = vendorLineupCells(row({ payoutPaise: 5, paymentDays: 30 }), false);
    expect(cells.payout).toBeNull();
    expect(cells.paymentDays).toBeNull();
  });
});
