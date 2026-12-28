import { STAGE_LABEL, type Stage } from "@fa/shared";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Joining } from "./queries";
import type { JoiningCounts } from "./queries";
import {
  JOINING_KPIS,
  billedFilter,
  billedQuery,
  clientFilter,
  droppedRow,
  invoiceAction,
  joinedAmounts,
  joinedRow,
  joiningKpiValue,
  joiningTermsLine,
  joiningView,
  joiningsFilter,
  joiningsKpiHref,
  joiningsQuery,
  opensInvoices,
  replacementDaysLabel,
  showsJoinerContact,
} from "./views";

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

  it("is every dropped placement, before or after joining, for the dropped view, of ?month= when valid (T-2362, T-2463)", () => {
    expect(joiningView("dropped")).toBe("dropped");
    expect(joiningsFilter("dropped", "")).toEqual({ dropped: true });
    expect(joiningsFilter("dropped", "2026-13")).toEqual({ dropped: true });
    expect(joiningsFilter("dropped", "2026-03")).toEqual({ dropped: true, month: "2026-03" });
  });

  it("is the India week, Monday to Sunday, for This week (T-2463)", () => {
    vi.useFakeTimers();
    expect(joiningView("week")).toBe("week");
    // Thu 12 Nov 2026.
    vi.setSystemTime(new Date("2026-11-12T06:00:00.000Z"));
    expect(joiningsFilter("week", "2026-03")).toEqual({ from: "2026-11-09", to: "2026-11-15" });
    // Sun 15 Nov, 18:29 UTC is still Sunday in India: the same week.
    vi.setSystemTime(new Date("2026-11-15T18:29:00.000Z"));
    expect(joiningsFilter("week", "")).toEqual({ from: "2026-11-09", to: "2026-11-15" });
    // 18:30 UTC is Monday 16 Nov in India: a new week.
    vi.setSystemTime(new Date("2026-11-15T18:30:00.000Z"));
    expect(joiningsFilter("week", "")).toEqual({ from: "2026-11-16", to: "2026-11-22" });
    // A week across the year end: Fri 1 Jan 2027.
    vi.setSystemTime(new Date("2027-01-01T06:00:00.000Z"));
    expect(joiningsFilter("week", "")).toEqual({ from: "2026-12-28", to: "2027-01-03" });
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
      lineupDate: "2026-11-01",
      joiningDate: "2026-11-02",
      lastWorkingDay: "2026-10-31",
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
      candidatePhone: "9876543210",
      candidateLocation: "Pune",
      referenceRemark: "Referred by Deepa",
      vendorRemark: "DOJ confirmed",
      managerRemark: "On time",
      ...over,
    }) as Joining;

  // A row as the API sends it to Accounts: no number or location keys at all.
  const withoutContact = (): Joining => {
    const j = joining();
    delete j.candidatePhone;
    delete j.candidateLocation;
    return j;
  };

  it("maps the number, location and both remarks (T-2482)", () => {
    expect(joinedRow(joining())).toMatchObject({ phone: "9876543210", location: "Pune", referenceRemark: "Referred by Deepa", managerRemark: "On time" });
  });

  it("shows a dash for a missing location or remark and for a number the API left out (T-2482)", () => {
    const row = joinedRow({ ...withoutContact(), referenceRemark: null, managerRemark: null });
    expect(row).toMatchObject({ phone: "—", location: "—", referenceRemark: "—", managerRemark: "—" });
    expect(joinedRow(joining({ candidateLocation: null })).location).toBe("—");
  });

  it("shows the number columns only when a row on the page carries the number (T-2482)", () => {
    const accounts = withoutContact();
    expect(showsJoinerContact([])).toBe(false);
    expect(showsJoinerContact([accounts, accounts])).toBe(false);
    expect(showsJoinerContact([accounts, joining()])).toBe(true);
    expect(showsJoinerContact([joining()])).toBe(true);
  });

  it("maps all ten columns", () => {
    expect(joinedRow(joining())).toEqual({
      date: "1 Nov 2026",
      candidate: "Deepa",
      client: "Deepa Pvt Ltd",
      jd: "Developer",
      source: "Vendor Deepa Staffing · Recruiter Deepa R",
      joiningDate: "2 Nov 2026",
      lastWorkingDay: "31 Oct 2026",
      employeeCode: "EMP-0042",
      ctc: "₹12,00,000",
      replacementPeriod: "90 days",
      payoutStatus: "Unpaid",
      confirmation: "Deepa TL, 2 Nov 2026, 12:00 pm",
      phone: "9876543210",
      location: "Pune",
      referenceRemark: "Referred by Deepa",
      vendorRemark: "DOJ confirmed",
      managerRemark: "On time",
    });
  });

  it("shows a dash for no vendor remark or a blank one (T-2484)", () => {
    expect(joinedRow(joining({ vendorRemark: null })).vendorRemark).toBe("—");
    expect(joinedRow(joining({ vendorRemark: "   " })).vendorRemark).toBe("—");
  });

  it("shows a dash for a missing EMP ID, CTC, replacement period and confirmation", () => {
    const row = joinedRow(joining({ employeeCode: null, annualCtcPaise: null, replacementDays: null, joinedConfirmation: null, lastWorkingDay: null }));
    expect(row.lastWorkingDay).toBe("—");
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
  });
});

describe("the client filter (T-2562)", () => {
  const CLIENT = "3f2b8c1e-5d4a-4c6b-9e7f-1a2b3c4d5e6f";
  const base = { status: null, billed: null, clientId: undefined, page: 1, pageSize: 20 };

  it("reads an id from the URL and nothing else", () => {
    expect(clientFilter(CLIENT)).toBe(CLIENT);
    for (const value of [null, "", "all", "3f2b8c1e"]) expect(clientFilter(value)).toBeUndefined();
  });

  it("leaves out every filter that is not set", () => {
    expect(joiningsQuery({ ...base, filter: { month: "2026-11" } })).toEqual({ month: "2026-11", page: 1, pageSize: 20 });
  });

  it("combines the client with the month, status, billed and page", () => {
    expect(joiningsQuery({ filter: { month: "2026-11" }, status: "ACTIVE", billed: false, clientId: CLIENT, page: 3, pageSize: 20 })).toEqual({
      month: "2026-11",
      status: "ACTIVE",
      billed: false,
      clientId: CLIENT,
      page: 3,
      pageSize: 20,
    });
  });

  it("combines the client with every tab's own filter", () => {
    for (const view of ["pending", "month", "today", "tomorrow", "week", "joined", "dropped"] as const) {
      const filter = joiningsFilter(view, "2026-11");
      expect(joiningsQuery({ ...base, filter, billed: true, clientId: CLIENT })).toEqual({ ...filter, billed: true, clientId: CLIENT, page: 1, pageSize: 20 });
    }
  });

  it("keeps the client and drops the page on every KPI link", () => {
    for (const kpi of JOINING_KPIS) {
      const params = new URL(joiningsKpiHref(kpi, new URLSearchParams({ clientId: CLIENT, page: "4" }), "2026-11"), "http://x").searchParams;
      expect(params.get("clientId")).toBe(CLIENT);
      expect(params.has("page")).toBe(false);
    }
  });
});

describe("joiningsKpiHref (T-2434, T-2463)", () => {
  it("lists the six cards in order", () => {
    expect([...JOINING_KPIS]).toEqual(["today", "thisWeek", "pending", "joinedThisMonth", "notJoinedOrDropped", "joiningRatio"]);
  });

  it("links each card to its view with the page's month and resets the page and status", () => {
    const search = new URLSearchParams("status=JOINED&page=3&q=x");
    expect(joiningsKpiHref("today", search, "2026-08")).toBe("/joinings?q=x&view=today");
    expect(joiningsKpiHref("thisWeek", search, "2026-08")).toBe("/joinings?q=x&view=week");
    expect(joiningsKpiHref("pending", search, "2026-08")).toBe("/joinings?q=x&view=pending");
    expect(joiningsKpiHref("joinedThisMonth", search, "2026-08")).toBe("/joinings?q=x&view=joined&month=2026-08");
    expect(joiningsKpiHref("notJoinedOrDropped", search, "2026-08")).toBe("/joinings?q=x&view=dropped&month=2026-08");
    expect(joiningsKpiHref("joiningRatio", search, "2026-08")).toBe("/joinings?q=x&view=joined&month=2026-08");
  });

  it("opens a list whose filter is the card's", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-11-12T06:00:00.000Z"));
    const read = (href: string) => {
      const url = new URL(href, "http://x");
      return joiningsFilter(joiningView(url.searchParams.get("view")), url.searchParams.get("month") ?? "");
    };
    const none = new URLSearchParams();
    expect(read(joiningsKpiHref("joinedThisMonth", none, "2026-11"))).toEqual({ joined: true, month: "2026-11" });
    expect(read(joiningsKpiHref("notJoinedOrDropped", none, "2026-11"))).toEqual({ dropped: true, month: "2026-11" });
    expect(read(joiningsKpiHref("today", none, "2026-11"))).toEqual({ from: "2026-11-12", to: "2026-11-12" });
    expect(read(joiningsKpiHref("thisWeek", none, "2026-11"))).toEqual({ from: "2026-11-09", to: "2026-11-15" });
    expect(read(joiningsKpiHref("pending", none, "2026-11"))).toEqual({ status: "SCHEDULED" });
  });

  it("keeps a month already in the URL for the day cards and sets the page's month for the month cards", () => {
    const search = new URLSearchParams("month=2026-03");
    expect(joiningsKpiHref("pending", search, "2026-03")).toBe("/joinings?month=2026-03&view=pending");
    expect(joiningsKpiHref("joinedThisMonth", search, "2026-11")).toBe("/joinings?month=2026-11&view=joined");
  });
});

describe("joiningKpiValue (T-2463)", () => {
  const counts = (over: Partial<JoiningCounts> = {}): JoiningCounts => ({
    today: 1,
    thisWeek: 4,
    pending: 2,
    joinedThisMonth: 6,
    notJoinedThisMonth: 2,
    droppedThisMonth: 1,
    joiningRatio: 67,
    dropped: 30,
    previous: { thisWeek: 3, joinedThisMonth: 5, notJoinedThisMonth: 1, droppedThisMonth: 0 },
    ...over,
  });

  it("gives this week and the month cards their period before, and none to today, pending and the ratio", () => {
    expect(joiningKpiValue("today", counts())).toEqual({ current: 1, previous: null });
    expect(joiningKpiValue("thisWeek", counts())).toEqual({ current: 4, previous: 3 });
    expect(joiningKpiValue("pending", counts())).toEqual({ current: 2, previous: null });
    expect(joiningKpiValue("joinedThisMonth", counts())).toEqual({ current: 6, previous: 5 });
    expect(joiningKpiValue("joiningRatio", counts())).toEqual({ current: 67, previous: null });
  });

  it("adds not joined and dropped of the month, never the all-time dropped", () => {
    expect(joiningKpiValue("notJoinedOrDropped", counts())).toEqual({ current: 3, previous: 1 });
  });

  it("keeps zeros and a null ratio", () => {
    const zero = counts({
      today: 0,
      thisWeek: 0,
      notJoinedThisMonth: 0,
      droppedThisMonth: 0,
      joiningRatio: null,
      previous: { thisWeek: 0, joinedThisMonth: 0, notJoinedThisMonth: 0, droppedThisMonth: 0 },
    });
    expect(joiningKpiValue("notJoinedOrDropped", zero)).toEqual({ current: 0, previous: 0 });
    expect(joiningKpiValue("joiningRatio", zero)).toEqual({ current: null, previous: null });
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

  const defaultName = (stage: Stage) => STAGE_LABEL[stage];

  it("names the previous stage as the agency renamed it (T-2508)", () => {
    expect(droppedRow(joining(), (stage) => (stage === "JOINED" ? "Onboarded" : stage)).previousStage).toBe("Onboarded");
  });

  it("maps only the six drop columns of a drop after joining; the sheet cells come from joinedRow (T-2506)", () => {
    expect(droppedRow(joining(), defaultName)).toEqual({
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
      defaultName,
    );
    expect(row).toMatchObject({
      when: "Before joining",
      previousStage: "Selected",
      replacementRequired: "No",
      payoutHold: "Not held",
    });
  });

  it("shows a dash for a missing drop date, reason, previous stage and an unknown replacement", () => {
    const row = droppedRow(joining({ droppedOn: null, dropReason: null, previousStage: null, replacementRequired: null }), defaultName);
    expect(row.dropDate).toBe("—");
    expect(row.dropReason).toBe("—");
    expect(row.previousStage).toBe("—");
    expect(row.replacementRequired).toBe("—");
  });

  it("names both holds, and a hold with no reason", () => {
    expect(droppedRow(joining({ payoutHold: { vendorPayoutHeld: true, incentiveHeld: true, reason: "Candidate dropped" } }), defaultName).payoutHold).toBe(
      "Vendor payout and Incentive held: Candidate dropped",
    );
    expect(droppedRow(joining({ payoutHold: { vendorPayoutHeld: false, incentiveHeld: true, reason: null } }), defaultName).payoutHold).toBe("Incentive held");
  });

  it("shows a dash when the role may not read payout holds (key left out, D-22362)", () => {
    const hidden = joining();
    delete hidden.payoutHold;
    expect(droppedRow(hidden, defaultName).payoutHold).toBe("—");
  });
});

describe("billed filter (T-2464)", () => {
  it("reads billed and unbilled, anything else is both", () => {
    expect(billedFilter("billed")).toBe("billed");
    expect(billedFilter("unbilled")).toBe("unbilled");
    expect(billedFilter(null)).toBeNull();
    expect(billedFilter("")).toBeNull();
    expect(billedFilter("BILLED")).toBeNull();
    expect(billedFilter("true")).toBeNull();
  });

  it("sends billed=true, billed=false or no billed key", () => {
    expect(billedQuery("billed")).toBe(true);
    expect(billedQuery("unbilled")).toBe(false);
    expect(billedQuery(null)).toBeNull();
  });
});

describe("invoice action and amounts (T-2464)", () => {
  const BILLING = { invoiceId: "inv-1", invoiceNumber: "FA/26-27/0007", invoiceStatus: "ISSUED" as const };
  const joining = (over: Partial<Joining> = {}): Joining =>
    ({
      id: "j-1",
      status: "JOINED",
      billing: null,
      replacementFor: null,
      replacementDays: 90,
      submission: {
        id: "s",
        stage: "JOINED",
        candidate: { id: "c", code: 1, name: "Deepa", currentCompany: null },
        requirement: { id: "r", code: 1, title: "Developer", client: { id: "cl", name: "Deepa Pvt Ltd" } },
      },
      ...over,
    }) as Joining;

  it("opens invoices for the Owner, a Manager and Accounts only", () => {
    expect((["BOSS", "MANAGER", "TL", "RECRUITER", "ACCOUNTS"] as const).filter(opensInvoices)).toEqual(["BOSS", "MANAGER", "ACCOUNTS"]);
  });

  it.each(["BOSS", "MANAGER", "ACCOUNTS"] as const)("gives a %s View invoice on a billed placement, to its invoice", (role) => {
    expect(invoiceAction(joining({ billing: BILLING }), role)).toEqual({ kind: "view", label: "View invoice", href: "/invoices?open=inv-1" });
  });

  const TODAY = "2026-12-02";
  const billable = (over: Partial<Joining> = {}) => joining({ billable: true, billableOn: TODAY, ...over });

  it.each(["BOSS", "ACCOUNTS"] as const)("gives a %s Raise invoice from the day it is in the raise list, with it ticked", (role) => {
    const action = invoiceAction(billable(), role, TODAY);
    if (action?.kind !== "raise") throw new Error("no Raise invoice");
    const url = new URL(action.href, "http://x");
    expect(url.pathname).toBe("/invoices");
    expect(url.searchParams.get("new")).toBe("1");
    expect(url.searchParams.get("billSubmission")).toBe("s");
    expect(url.searchParams.get("billCandidate")).toBe("Deepa");
  });

  it("says the day it becomes billable before that day, with no link to an empty list (T-2515)", () => {
    expect(invoiceAction(billable({ billableOn: "2026-12-03" }), "BOSS", TODAY)).toEqual({ kind: "later", label: "Billable from 3 Dec 2026" });
    expect(invoiceAction(billable({ billableOn: "2026-12-01" }), "BOSS", TODAY)?.kind).toBe("raise");
  });

  it("counts today in India (T-2515)", () => {
    vi.useFakeTimers();
    // 19:00 UTC on 1 Dec is 2 Dec in India.
    vi.setSystemTime(new Date("2026-12-01T19:00:00Z"));
    expect(invoiceAction(billable(), "BOSS")?.kind).toBe("raise");
    vi.setSystemTime(new Date("2026-12-01T18:00:00Z"));
    expect(invoiceAction(billable(), "BOSS")?.kind).toBe("later");
  });

  it("follows the API's billable rule at every status, a drop after the replacement period included (T-2515)", () => {
    for (const status of ["SCHEDULED", "JOINED", "ACTIVE", "DROPPED", "NOT_JOINED"] as const) {
      expect(invoiceAction(billable({ status }), "BOSS", TODAY)?.kind).toBe("raise");
      expect(invoiceAction(joining({ status, billable: false, billableOn: null }), "BOSS", TODAY)).toBeNull();
      // The key is left out for a role that gets no amounts.
      expect(invoiceAction(joining({ status }), "BOSS", TODAY)).toBeNull();
    }
  });

  it("gives a Manager no Raise: only the invoice writers raise", () => {
    expect(invoiceAction(billable(), "MANAGER", TODAY)).toBeNull();
    expect(invoiceAction(billable({ billableOn: "2027-01-01" }), "MANAGER", TODAY)).toBeNull();
  });

  it.each(["TL", "RECRUITER"] as const)("gives a %s no invoice action, billed or not", (role) => {
    expect(invoiceAction(billable(), role, TODAY)).toBeNull();
    expect(invoiceAction(joining({ billing: BILLING }), role)).toBeNull();
  });

  const amounts = (over: Partial<NonNullable<Joining["amounts"]>> = {}): NonNullable<Joining["amounts"]> => ({
    clientFeePaise: null,
    vendorPayoutPaise: null,
    incentivePaise: null,
    expectedPaise: null, expectedDueOn: null, expectedDueInDays: null, expectedState: null, expectedWaitingPaise: null,
    inMonthlySlab: false,
    paymentTermsDays: 30,
    ...over,
  });

  it("never says ₹0 for a recruiter payout not raised: expected, in a slab, or a dash (T-2514)", () => {
    const recruiter = (over: Parameters<typeof amounts>[0]) => {
      const cells = joinedAmounts(joining({ amounts: amounts(over) }));
      return [cells?.recruiter, cells?.recruiterHint];
    };
    expect(recruiter({})).toEqual(["—", null]);
    expect(recruiter({ inMonthlySlab: true })).toEqual(["In monthly slab", null]);
    expect(recruiter({ expectedPaise: 100_000, expectedDueInDays: 20, expectedState: "EXPECTED" })).toEqual(["Expected ₹1,000", "Due in 20 days"]);
    expect(recruiter({ expectedPaise: 100_000, expectedDueInDays: 20, expectedState: "EXPECTED", expectedWaitingPaise: 50_000 })).toEqual([
      "Expected ₹1,000",
      "Due in 20 days · plus expected ₹500 once the client pays",
    ]);
    expect(recruiter({ incentivePaise: 50_000, expectedPaise: 100_000, expectedState: "WAITS_FOR_CLIENT" })).toEqual(["₹500", "Expected ₹1,000 · Once the client pays"]);
  });

  it("formats the money in rupees, keeps 0 as ₹0 and a missing amount as a dash", () => {
    expect(
      joinedAmounts(joining({ amounts: amounts({ clientFeePaise: 12_000_000, vendorPayoutPaise: 1_000_000, incentivePaise: 0, paymentTermsDays: 30 }) })),
    ).toEqual({ clientFee: "₹1,20,000", clientFeeHint: null, vendor: "₹10,000", recruiter: "₹0", recruiterHint: null, paymentDays: "30 days" });
    expect(
      joinedAmounts(joining({ amounts: amounts({ clientFeePaise: null, vendorPayoutPaise: null, incentivePaise: 50, paymentTermsDays: 0 }) })),
    ).toEqual({ clientFee: "—", clientFeeHint: null, vendor: "—", recruiter: "₹0.50", recruiterHint: null, paymentDays: "0 days" });
    expect(joinedAmounts(joining({ amounts: amounts({ clientFeePaise: 0, vendorPayoutPaise: 0, incentivePaise: 0, paymentTermsDays: 1 }) }))?.paymentDays).toBe("1 day");
  });

  it("gives no amounts when the API left the key out for the role", () => {
    expect(joinedAmounts(joining())).toBeNull();
  });

  it("words the sheet's terms line from what the role is sent", () => {
    expect(joiningTermsLine(joining({ amounts: amounts({ clientFeePaise: null, vendorPayoutPaise: null, incentivePaise: 0, paymentTermsDays: 45 }) }))).toBe(
      "Replacement period 90 days · Payment due 45 days after the invoice",
    );
    expect(joiningTermsLine(joining())).toBe("Replacement period 90 days");
    expect(joiningTermsLine(joining({ replacementDays: null }))).toBeNull();
    expect(joiningTermsLine(joining({ replacementDays: 1, amounts: amounts({ clientFeePaise: null, vendorPayoutPaise: null, incentivePaise: 0, paymentTermsDays: 1 }) }))).toBe(
      "Replacement period 1 day · Payment due 1 day after the invoice",
    );
  });
});
