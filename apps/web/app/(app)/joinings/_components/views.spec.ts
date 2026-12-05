import { afterEach, describe, expect, it, vi } from "vitest";
import type { Joining } from "./queries";
import { JOINING_KPIS, droppedRow, joinedRow, joiningView, joiningsFilter, joiningsKpiHref, replacementDaysLabel } from "./views";

afterEach(() => {
  vi.useRealTimers();
});

describe("joiningView", () => {
  it("reads today and tomorrow, and falls back to the month view", () => {
    expect(joiningView("today")).toBe("today");
    expect(joiningView("tomorrow")).toBe("tomorrow");
    expect(joiningView("month")).toBe("month");
    expect(joiningView(null)).toBe("month");
    expect(joiningView("TODAY")).toBe("month");
  });
});

describe("joiningsFilter", () => {
  it("is every Pending joining for the pending view, with no date (T-2157)", () => {
    expect(joiningView("pending")).toBe("pending");
    expect(joiningsFilter("pending", "2026-03")).toEqual({ status: "SCHEDULED" });
  });

  it("is every dropped placement, before or after joining, for the dropped view, with no date (T-2362)", () => {
    expect(joiningView("dropped")).toBe("dropped");
    expect(joiningsFilter("dropped", "2026-03")).toEqual({ dropped: true });
  });

  it("is one India day for Today and Tomorrow, moving at India midnight (18:30 UTC)", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-10-09T18:29:59.000Z"));
    expect(joiningsFilter("today", "")).toEqual({ from: "2026-10-09", to: "2026-10-09" });
    expect(joiningsFilter("tomorrow", "")).toEqual({ from: "2026-10-10", to: "2026-10-10" });
    // 19:00 UTC on 9 Oct is 00:30 on 10 Oct in India: yesterday's Tomorrow is now Today.
    vi.setSystemTime(new Date("2026-10-09T19:00:00.000Z"));
    expect(joiningsFilter("today", "")).toEqual({ from: "2026-10-10", to: "2026-10-10" });
    expect(joiningsFilter("tomorrow", "")).toEqual({ from: "2026-10-11", to: "2026-10-11" });
  });

  it("crosses a month and a year end", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-31T06:00:00.000Z"));
    expect(joiningsFilter("tomorrow", "")).toEqual({ from: "2027-01-01", to: "2027-01-01" });
  });

  it("ignores the month in the URL for a day view", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-10-09T19:00:00.000Z"));
    expect(joiningsFilter("today", "2026-03")).toEqual({ from: "2026-10-10", to: "2026-10-10" });
  });

  it("is the month in the URL for the month view, or this India month", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-10-31T19:00:00.000Z"));
    expect(joiningsFilter("month", "2026-03")).toEqual({ month: "2026-03" });
    expect(joiningsFilter("month", "")).toEqual({ month: "2026-11" });
    expect(joiningsFilter("month", "2026-13")).toEqual({ month: "2026-11" });
  });
});

describe("replacementDaysLabel", () => {
  it("words days left, today and overdue", () => {
    expect(replacementDaysLabel(3)).toBe("3 days left");
    expect(replacementDaysLabel(1)).toBe("1 day left");
    expect(replacementDaysLabel(0)).toBe("Due today");
    expect(replacementDaysLabel(-1)).toBe("Overdue by 1 day");
    expect(replacementDaysLabel(-4)).toBe("Overdue by 4 days");
  });

  it("reads the replacements view", () => {
    expect(joiningView("replacements")).toBe("replacements");
  });
});

describe("the Joined tab (T-2361)", () => {
  it("reads the joined view and asks for confirmed joinings only, with no date unless ?month= names one (T-2434)", () => {
    expect(joiningView("joined")).toBe("joined");
    expect(joiningsFilter("joined", "")).toEqual({ joined: true });
    expect(joiningsFilter("joined", "2026-03")).toEqual({ joined: true, month: "2026-03" });
  });

  const joining = (over: Partial<Joining> = {}): Joining =>
    ({
      id: "j",
      joiningDate: "2026-11-02",
      annualCtcPaise: 120_000_000,
      employeeCode: "EMP-0042",
      replacementDays: 90,
      payoutStatus: "DUE",
      joinedConfirmation: { by: { id: "u", name: "Deepa TL" }, at: "2026-11-02T06:30:00.000Z" },
      submission: {
        id: "s",
        stage: "JOINED",
        candidate: { id: "c", code: 1, name: "Deepa", currentCompany: null },
        requirement: { id: "r", code: 1, title: "Developer", client: { id: "cl", name: "Deepa Pvt Ltd" } },
      },
      recruiter: { id: "u2", name: "Deepa R" },
      vendor: { id: "v", code: 1, name: "Deepa Staffing" },
      ...over,
    }) as Joining;

  it("maps all ten columns", () => {
    expect(joinedRow(joining())).toEqual({
      candidate: "Deepa",
      client: "Deepa Pvt Ltd",
      jd: "Developer",
      source: "Vendor Deepa Staffing · Recruiter Deepa R",
      joiningDate: "2 Nov 2026",
      employeeCode: "EMP-0042",
      ctc: "₹12,00,000",
      replacementPeriod: "90 days",
      payoutStatus: "Due",
      confirmation: "Deepa TL, 2 Nov 2026, 12:00 pm",
    });
  });

  it("shows a dash for a missing EMP ID, CTC, replacement period and confirmation", () => {
    const row = joinedRow(joining({ employeeCode: null, annualCtcPaise: null, replacementDays: null, joinedConfirmation: null }));
    expect(row.employeeCode).toBe("—");
    expect(row.ctc).toBe("—");
    expect(row.replacementPeriod).toBe("—");
    expect(row.confirmation).toBe("—");
  });

  it("words one day, a zero CTC and own sourcing", () => {
    const row = joinedRow(joining({ replacementDays: 1, annualCtcPaise: 0, vendor: null }));
    expect(row.replacementPeriod).toBe("1 day");
    expect(row.ctc).toBe("₹0");
    expect(row.source).toBe("Recruiter Deepa R");
  });

  it("says No payout for null and a dash when the role may not read payouts (key left out, D-22361)", () => {
    expect(joinedRow(joining({ payoutStatus: null })).payoutStatus).toBe("No payout");
    expect(joinedRow(joining({ payoutStatus: "PAID" })).payoutStatus).toBe("Paid");
    expect(joinedRow(joining({ payoutStatus: "CANCELLED" })).payoutStatus).toBe("Cancelled");
    const hidden = joining();
    delete hidden.payoutStatus;
    expect(joinedRow(hidden).payoutStatus).toBe("—");
  });
});

describe("the Joined view's month (T-2434)", () => {
  it("is every confirmed joining without ?month=, or with one that is not a month", () => {
    expect(joiningsFilter("joined", "")).toEqual({ joined: true });
    expect(joiningsFilter("joined", "2026-13")).toEqual({ joined: true });
    expect(joiningsFilter("joined", "March")).toEqual({ joined: true });
  });

  it("is that month's joinings with a valid ?month=", () => {
    expect(joiningsFilter("joined", "2026-11")).toEqual({ joined: true, month: "2026-11" });
  });

  it("leaves the other views as they were", () => {
    expect(joiningsFilter("pending", "2026-11")).toEqual({ status: "SCHEDULED" });
    expect(joiningsFilter("dropped", "2026-11")).toEqual({ dropped: true });
  });
});

describe("joiningsKpiHref (T-2434)", () => {
  it("lists the four cards in order", () => {
    expect([...JOINING_KPIS]).toEqual(["today", "pending", "joinedThisMonth", "dropped"]);
  });

  it("links each card to its view and resets the page and status", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-11-12T06:00:00.000Z"));
    const search = new URLSearchParams("status=JOINED&page=3&q=x");
    expect(joiningsKpiHref("today", search)).toBe("/joinings?q=x&view=today");
    expect(joiningsKpiHref("pending", search)).toBe("/joinings?q=x&view=pending");
    expect(joiningsKpiHref("dropped", search)).toBe("/joinings?q=x&view=dropped");
    expect(joiningsKpiHref("joinedThisMonth", search)).toBe("/joinings?q=x&view=joined&month=2026-11");
  });

  it("names the India month, which has already turned at 19:00 UTC on a month end", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-10-31T19:00:00.000Z"));
    expect(joiningsKpiHref("joinedThisMonth", new URLSearchParams())).toBe("/joinings?view=joined&month=2026-11");
    vi.setSystemTime(new Date("2026-10-31T18:29:00.000Z"));
    expect(joiningsKpiHref("joinedThisMonth", new URLSearchParams())).toBe("/joinings?view=joined&month=2026-10");
  });

  it("opens a list whose filter is the card's: the joined card's link is read back as joined + this month", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-11-12T06:00:00.000Z"));
    const url = new URL(joiningsKpiHref("joinedThisMonth", new URLSearchParams()), "http://x");
    expect(joiningsFilter(joiningView(url.searchParams.get("view")), url.searchParams.get("month") ?? "")).toEqual({ joined: true, month: "2026-11" });
    const today = new URL(joiningsKpiHref("today", new URLSearchParams()), "http://x");
    expect(joiningsFilter(joiningView(today.searchParams.get("view")), "")).toEqual({ from: "2026-11-12", to: "2026-11-12" });
  });

  it("keeps a month already in the URL for the other cards (it is ignored there) and replaces it for Joined", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-11-12T06:00:00.000Z"));
    const search = new URLSearchParams("month=2026-03");
    expect(joiningsKpiHref("pending", search)).toBe("/joinings?month=2026-03&view=pending");
    expect(joiningsKpiHref("joinedThisMonth", search)).toBe("/joinings?month=2026-11&view=joined");
  });
});

describe("the Dropped tab (T-2362)", () => {
  const joining = (over: Partial<Joining> = {}): Joining =>
    ({
      id: "j",
      joiningDate: "2026-11-02",
      droppedOn: "2026-11-20",
      dropReason: "Better offer",
      droppedAfterJoining: true,
      previousStage: "JOINED",
      replacementRequired: true,
      payoutHold: { vendorPayoutHeld: true, incentiveHeld: false, reason: "Dropped in period" },
      submission: {
        id: "s",
        stage: "DROPPED",
        candidate: { id: "c", code: 1, name: "Deepa", currentCompany: null },
        requirement: { id: "r", code: 1, title: "Developer", client: { id: "cl", name: "Deepa Pvt Ltd" } },
      },
      recruiter: { id: "u2", name: "Deepa R" },
      vendor: { id: "v", code: 1, name: "Deepa Staffing" },
      ...over,
    }) as Joining;

  it("maps all ten columns of a drop after joining", () => {
    expect(droppedRow(joining())).toEqual({
      candidate: "Deepa",
      client: "Deepa Pvt Ltd",
      jd: "Developer",
      source: "Vendor Deepa Staffing · Recruiter Deepa R",
      dropDate: "20 Nov 2026",
      dropReason: "Better offer",
      previousStage: "Joined",
      when: "After joining",
      replacementRequired: "Yes",
      payoutHold: "Vendor payout held: Dropped in period",
    });
  });

  it("maps a drop before joining from Selected, owed no replacement, by own sourcing", () => {
    const row = droppedRow(
      joining({
        droppedAfterJoining: false,
        previousStage: "SELECTED",
        replacementRequired: false,
        vendor: null,
        payoutHold: { vendorPayoutHeld: false, incentiveHeld: false, reason: null },
      }),
    );
    expect(row).toMatchObject({
      when: "Before joining",
      previousStage: "Selected",
      replacementRequired: "No",
      source: "Recruiter Deepa R",
      payoutHold: "Not held",
    });
  });

  it("shows a dash for a missing drop date, reason, previous stage and an unknown replacement", () => {
    const row = droppedRow(joining({ droppedOn: null, dropReason: null, previousStage: null, replacementRequired: null }));
    expect(row.dropDate).toBe("—");
    expect(row.dropReason).toBe("—");
    expect(row.previousStage).toBe("—");
    expect(row.replacementRequired).toBe("—");
  });

  it("names both holds, and a hold with no reason", () => {
    expect(droppedRow(joining({ payoutHold: { vendorPayoutHeld: true, incentiveHeld: true, reason: "Candidate dropped" } })).payoutHold).toBe(
      "Vendor payout and Incentive held: Candidate dropped",
    );
    expect(droppedRow(joining({ payoutHold: { vendorPayoutHeld: false, incentiveHeld: true, reason: null } })).payoutHold).toBe("Incentive held");
  });

  it("shows a dash when the role may not read payout holds (key left out, D-22362)", () => {
    const hidden = joining();
    delete hidden.payoutHold;
    expect(droppedRow(hidden).payoutHold).toBe("—");
  });
});
