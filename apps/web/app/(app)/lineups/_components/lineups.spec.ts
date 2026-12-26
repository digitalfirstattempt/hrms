import { describe, expect, it } from "vitest";
import {
  DASH,
  FEE_TOTAL_CAPPED,
  clientPosition,
  dash,
  daysText,
  feeTotalText,
  lineupActions,
  lineupCells,
  lineupColumns,
  lineupLabels,
  lineupsQuery,
  outcomeBadges,
  outcomeChoices,
  paidByMonthlySlab,
  moneyText,
  referenceOf,
  srNo,
  vendorRemarkText,
  type LineupFilters,
  type LineupRow,
} from "./lineups";
import { clientFeeHint } from "@/lib/client-fee-hint";

const ME = "6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e";
const OTHER = "7a2d3b5f-1c8e-4d2f-8b66-3e4f5a6b7c8d";

const row = (over: Partial<LineupRow> = {}): LineupRow => ({
  id: "sub-1",
  interviewAt: null,
  interviewTimeSet: true,
  updatedAt: "2026-12-10T05:00:00.000Z",
  lineupDate: null,
  candidate: { id: "cand-1", code: 7, name: "Deepa", phone: "9876543210", currentLocation: null },
  requirement: { id: "req-1", code: 12, title: "Telecaller", client: { id: "cli-1", name: "Deepa Textiles" } },
  owner: { id: ME, name: "Deepa Rao" },
  vendor: null,
  stage: "SELECTED",
  status: null,
  postInterviewStatus: null,
  postInterviewNote: null,
  joiningDate: null,
  employeeCode: null,
  lastWorkingDay: null,
  referenceRemark: null,
  vendorRemark: null,
  managerRemark: null,
  payoutPaise: null,
  payoutBucket: null,
  paymentTermsDays: 30,
  dueOn: null,
  dueInDays: null,
  replacement: false,
  inMonthlySlab: false,
  expectedPaise: null,
  expectedDueOn: null,
  expectedDueInDays: null,
  expectedState: null,
  expectedWaitingPaise: null,
  ...over,
});

describe("cells", () => {
  it("shows a dash for every missing value", () => {
    const cells = lineupCells(row());
    expect(cells).toMatchObject({
      date: DASH,
      due: null,
      interview: DASH,
      location: DASH,
      joiningDate: DASH,
      employeeCode: DASH,
      lastWorkingDay: DASH,
      referenceRemark: DASH,
      managerRemark: DASH,
      payout: DASH,
      clientFee: DASH,
      vendorPayout: DASH,
      vendorRemark: null,
    });
    expect(dash("   ")).toBe(DASH);
    expect(dash(undefined)).toBe(DASH);
  });

  it("formats dates, money, days and the job", () => {
    const cells = lineupCells(
      row({
        joiningDate: "2026-12-15",
        lastWorkingDay: "2027-01-31",
        employeeCode: "EMP-9",
        payoutPaise: 250000,
        paymentTermsDays: 45,
        clientFeePaise: 5000000,
        candidate: { id: "c", code: 7, name: "Deepa", phone: "9876543210", currentLocation: "Pune" },
        referenceRemark: "Joined on time",
      }),
    );
    expect(cells).toMatchObject({
      joiningDate: "15 Dec 2026",
      lastWorkingDay: "31 Jan 2027",
      employeeCode: "EMP-9",
      payout: "₹2,500",
      paymentDays: "45 days",
      clientFee: "₹50,000",
      location: "Pune",
      referenceRemark: "Joined on time",
      clientPosition: "Deepa Textiles · REQ-0012 Telecaller",
    });
    expect(clientPosition(row())).toBe("Deepa Textiles · REQ-0012 Telecaller");
  });

  it("shows the Date column as a business day (T-2496)", () => {
    expect(lineupCells(row({ lineupDate: "2026-12-13" })).date).toBe("13 Dec 2026");
  });

  it.each([
    [10, "Due in 10 days"],
    [0, "Due today"],
    [-3, "Overdue by 3 days"],
  ])("says the own payout's due day %i as %s (T-2496)", (dueInDays, text) => {
    expect(lineupCells(row({ payoutPaise: 250000, dueOn: "2026-12-26", dueInDays })).due).toBe(text);
  });

  it("says what an own payout with no due day waits for, as on My incentives (T-2508)", () => {
    expect(lineupCells(row({ payoutPaise: 250000, payoutBucket: "EXPECTED" })).due).toBe("Once the client pays");
    expect(lineupCells(row({ payoutPaise: 250000, payoutBucket: "HELD" })).due).toBe("On hold");
    expect(lineupCells(row({ payoutPaise: 250000, payoutBucket: "RECEIVED" })).due).toBeNull();
  });

  it("shows an expected payout with its own due text until it is raised, then the raised one (T-2514)", () => {
    const expected = { expectedPaise: 100_000, expectedDueOn: "2027-01-05", expectedDueInDays: 20, expectedState: "EXPECTED" as const };
    expect(lineupCells(row(expected))).toMatchObject({ payout: "Expected ₹1,000", due: "Due in 20 days", morePayout: null });
    expect(lineupCells(row({ ...expected, expectedWaitingPaise: 50_000 }))).toMatchObject({
      payout: "Expected ₹1,000",
      due: "Due in 20 days",
      morePayout: "plus expected ₹500 once the client pays",
    });
    expect(lineupCells(row({ payoutPaise: 100_000, dueInDays: 0 }))).toMatchObject({ payout: "₹1,000", due: "Due today", morePayout: null });
    // A part already raised on the client's money, and the rest still to come: two figures, never one sum.
    expect(lineupCells(row({ payoutPaise: 50_000, payoutBucket: "RECEIVED", expectedPaise: 70_000, expectedState: "WAITS_FOR_CLIENT" }))).toMatchObject({
      payout: "₹500",
      due: null,
      morePayout: "Expected ₹700 · Once the client pays",
    });
  });

  it("links to the slab only when nothing is raised or expected (T-2514)", () => {
    expect(paidByMonthlySlab(row({ inMonthlySlab: true }))).toBe(true);
    expect(paidByMonthlySlab(row({ inMonthlySlab: true, expectedPaise: 100_000, expectedDueInDays: 3, expectedState: "EXPECTED" }))).toBe(false);
    expect(paidByMonthlySlab(row({ inMonthlySlab: true, expectedState: "NO_FEE" }))).toBe(true);
  });

  it("shows nothing under the payout with no due day (T-2496)", () => {
    expect(lineupCells(row({ dueOn: null, dueInDays: null })).due).toBeNull();
  });

  it("shows a zero payout and zero days as real values, not dashes", () => {
    expect(moneyText(0)).toBe("₹0");
    expect(daysText(0)).toBe("0 days");
    expect(daysText(1)).toBe("1 day");
    expect(moneyText(undefined)).toBe(DASH);
  });

  it("shows the vendor payout as money, a zero payout as ₹0 (T-2480)", () => {
    expect(lineupCells(row({ vendorPayoutPaise: 1000000 })).vendorPayout).toBe("₹10,000");
    expect(lineupCells(row({ vendorPayoutPaise: 0 })).vendorPayout).toBe("₹0");
    expect(lineupCells(row({ vendorPayoutPaise: null })).vendorPayout).toBe(DASH);
  });

  it("shows the vendor remark apart from the reference remark, only for a vendor row or a set remark (T-2480)", () => {
    const vendor = { id: "v", name: "Deepa Staffing" };
    expect(vendorRemarkText(row())).toBeNull();
    expect(vendorRemarkText(row({ vendorRemark: "   " }))).toBeNull();
    expect(vendorRemarkText(row({ vendor }))).toBe(DASH);
    expect(vendorRemarkText(row({ vendor, vendorRemark: "DOJ confirmed" }))).toBe("DOJ confirmed");
    const cells = lineupCells(row({ vendor, referenceRemark: "Called her", vendorRemark: "DOJ confirmed" }));
    expect(cells.referenceRemark).toBe("Called her");
    expect(cells.vendorRemark).toBe("DOJ confirmed");
  });

  it("numbers rows across pages (T-2480)", () => {
    expect(srNo(1, 25, 0)).toBe(1);
    expect(srNo(1, 25, 24)).toBe(25);
    expect(srNo(2, 25, 0)).toBe(26);
    expect(srNo(3, 10, 4)).toBe(25);
  });

  it("names the vendor as the reference, else the owning recruiter", () => {
    expect(referenceOf(row())).toBe("Deepa Rao");
    expect(referenceOf(row({ vendor: { id: "v", name: "Deepa Staffing" } }))).toBe("Deepa Staffing");
  });
});

describe("labels", () => {
  it("shows Billed and Replacement only when the API sent true", () => {
    expect(lineupLabels(row({ billed: true, replacement: true }))).toEqual(["Billed", "Replacement"]);
    expect(lineupLabels(row({ billed: false, replacement: false }))).toEqual([]);
    // A Recruiter's row has no billed key at all: nothing is guessed.
    expect(lineupLabels(row())).toEqual([]);
  });

  it("shows Replacement on a Recruiter's row, which has no billed or fee key (D-22496)", () => {
    const recruiterRow = row({ replacement: true });
    expect("billed" in recruiterRow).toBe(false);
    expect("clientFeePaise" in recruiterRow).toBe(false);
    expect(lineupLabels(recruiterRow)).toEqual(["Replacement"]);
  });

  it("shows the filter fee total only when the API sent one", () => {
    expect(feeTotalText({ clientFeeTotalPaise: 750000 })).toBe("Client fee for this filter (billable only): ₹7,500");
    expect(feeTotalText({ clientFeeTotalPaise: 0 })).toBe("Client fee for this filter (billable only): ₹0");
    expect(feeTotalText({})).toBeNull();
  });

  it("says to narrow the filter, never a partial sum, when the API capped the total (T-2480)", () => {
    expect(feeTotalText({ clientFeeTotalCapped: true })).toBe(FEE_TOTAL_CAPPED);
    expect(feeTotalText({ clientFeeTotalCapped: false, clientFeeTotalPaise: 100 })).toBe("Client fee for this filter (billable only): ₹1");
  });
});

describe("columns by role", () => {
  it("adds the client fee and vendor payout for the Owner and Managers only", () => {
    for (const role of ["BOSS", "MANAGER"] as const) {
      expect(lineupColumns(role)).toContain("clientFee");
      expect(lineupColumns(role)).toContain("vendorPayout");
      // Next to the payment days in the Payout cell, as in the sheet (T-2515).
      expect(lineupColumns(role)[lineupColumns(role).indexOf("payout") + 1]).toBe("replacement");
    }
    for (const role of ["TL", "RECRUITER"] as const) {
      expect(lineupColumns(role)).not.toContain("clientFee");
      expect(lineupColumns(role)).not.toContain("vendorPayout");
      expect(lineupColumns(role)).not.toContain("replacement");
    }
  });

  it("keeps the actions last and the payout for everyone", () => {
    for (const role of ["BOSS", "MANAGER", "TL", "RECRUITER"] as const) {
      const columns = lineupColumns(role);
      expect(columns[0]).toBe("srNo");
      // The Date column follows Sr no for every role (T-2496).
      expect(columns[1]).toBe("date");
      expect(columns[2]).toBe("candidate");
      expect(columns.at(-1)).toBe("actions");
      expect(columns).toContain("payout");
      expect(columns).toContain("remarks");
    }
  });
});

describe("replacement terms (T-2515)", () => {
  it("shows the period in days and names the candidate replaced", () => {
    expect(lineupCells(row({ replacementDays: 90, replacementFor: { joiningId: "j0", candidateName: "Deepa K" } }))).toMatchObject({ replacementPeriod: "90 days", replacementFor: "Replacement for Deepa K" });
    expect(lineupCells(row({ replacementDays: 1, replacementFor: null }))).toMatchObject({ replacementPeriod: "1 day", replacementFor: null });
    expect(lineupCells(row({ replacementDays: 0 })).replacementPeriod).toBe("0 days");
  });
  it("shows a dash for none, and nothing for a role the API sends none", () => {
    expect(lineupCells(row({ replacementDays: null })).replacementPeriod).toBe("—");
    expect(lineupCells(row())).toMatchObject({ replacementPeriod: "—", replacementFor: null });
  });
});

describe("row actions", () => {
  it("offers Set outcome to every role", () => {
    for (const role of ["BOSS", "MANAGER", "TL", "RECRUITER"] as const) {
      expect(lineupActions(row(), { id: OTHER, role }).setOutcome).toBe(true);
    }
  });

  it("keeps a Selected or Rejected outcome from a Team Lead and a Recruiter (T-2537, D-22533)", () => {
    for (const postInterviewStatus of ["SELECTED", "REJECTED"] as const) {
      const can = (role: "BOSS" | "MANAGER" | "TL" | "RECRUITER") => lineupActions(row({ postInterviewStatus }), { id: ME, role }).setOutcome;
      expect([can("BOSS"), can("MANAGER"), can("TL"), can("RECRUITER")]).toEqual([true, true, false, false]);
    }
    expect(lineupActions(row({ postInterviewStatus: "HR_SELECT" }), { id: ME, role: "TL" }).setOutcome).toBe(true);
  });

  it("lets only the row's owner edit the remark by reference", () => {
    expect(lineupActions(row(), { id: ME, role: "RECRUITER" }).referenceRemark).toBe(true);
    expect(lineupActions(row(), { id: OTHER, role: "RECRUITER" }).referenceRemark).toBe(false);
    expect(lineupActions(row(), { id: OTHER, role: "MANAGER" }).referenceRemark).toBe(false);
  });

  it("lets only the Owner and Managers edit the remark by manager", () => {
    expect(lineupActions(row(), { id: OTHER, role: "BOSS" }).managerRemark).toBe(true);
    expect(lineupActions(row(), { id: OTHER, role: "MANAGER" }).managerRemark).toBe(true);
    expect(lineupActions(row(), { id: ME, role: "TL" }).managerRemark).toBe(false);
    expect(lineupActions(row(), { id: ME, role: "RECRUITER" }).managerRemark).toBe(false);
  });

  describe("outcomeBadges", () => {
    it("shows the stage when no outcome is set", () => {
      expect(outcomeBadges(row({ postInterviewStatus: null, stage: "SELECTED" }))).toEqual({ outcome: false, stage: true });
    });
    it("shows only the outcome while the stage is not final", () => {
      expect(outcomeBadges(row({ postInterviewStatus: "HR_SELECT", stage: "INTERVIEW_COMPLETED" }))).toEqual({ outcome: true, stage: false });
      expect(outcomeBadges(row({ postInterviewStatus: "SELECTED", stage: "SELECTED" }))).toEqual({ outcome: true, stage: false });
    });
    it("shows Selected next to an earlier round's outcome, like the Selected page (T-2507)", () => {
      expect(outcomeBadges(row({ postInterviewStatus: "FIRST_ROUND_DONE", stage: "SELECTED" }))).toEqual({ outcome: true, stage: true });
    });
    it("drops a Rejected outcome the candidate has moved past, and keeps it after a reopen (T-2507, D-22469)", () => {
      expect(outcomeBadges(row({ postInterviewStatus: "REJECTED", stage: "SELECTED" }))).toEqual({ outcome: false, stage: true });
      expect(outcomeBadges(row({ postInterviewStatus: "REJECTED", stage: "JOINED" }))).toEqual({ outcome: false, stage: true });
      expect(outcomeBadges(row({ postInterviewStatus: "REJECTED", stage: "INTERVIEW_SCHEDULED" }))).toEqual({ outcome: true, stage: false });
    });
    it("keeps Joined and Dropped visible next to a hand-set outcome", () => {
      expect(outcomeBadges(row({ postInterviewStatus: "HR_SELECT", stage: "JOINED" }))).toEqual({ outcome: true, stage: true });
      expect(outcomeBadges(row({ postInterviewStatus: "REJECTED", stage: "DROPPED" }))).toEqual({ outcome: true, stage: true });
    });
    it("shows only the stage badge for Dropped / Not interested, which the page names Not interested (T-2484)", () => {
      expect(outcomeBadges(row({ postInterviewStatus: "REJECTED", stage: "DROPPED", status: "NOT_INTERESTED" }))).toEqual({ outcome: false, stage: true });
      expect(outcomeBadges(row({ postInterviewStatus: "REJECTED", stage: "DROPPED", status: "NO_SHOW" }))).toEqual({ outcome: true, stage: true });
    });
  });
});

describe("clientFeeHint (T-2484, D-22484)", () => {
  it("says Not billable for a fee on a joining dropped inside the replacement period", () => {
    expect(clientFeeHint(row({ stage: "DROPPED", clientFeePaise: 5_000_000, billable: false }))).toBe("Not billable");
  });
  it("says Not billable yet for a fee on a joining not joined yet", () => {
    expect(clientFeeHint(row({ stage: "SELECTED", clientFeePaise: 5_000_000, billable: false }))).toBe("Not billable yet");
  });
  it("says nothing for a billable row, a row with no fee, a fee of null or no flag at all", () => {
    expect(clientFeeHint(row({ stage: "JOINED", clientFeePaise: 5_000_000, billable: true }))).toBeNull();
    expect(clientFeeHint(row({ clientFeePaise: null, billable: false }))).toBeNull();
    expect(clientFeeHint(row({ billable: false }))).toBeNull();
    expect(clientFeeHint(row({ clientFeePaise: 5_000_000 }))).toBeNull();
  });
  it("says nothing for a Selected row billed per selection, and Not billable once it dropped (T-2505)", () => {
    expect(clientFeeHint(row({ stage: "SELECTED", joiningDate: null, clientFeePaise: 4_200_000, billable: true }))).toBeNull();
    expect(clientFeeHint(row({ stage: "DROPPED", clientFeePaise: 4_200_000, billable: false }))).toBe("Not billable");
  });
  it("still hints a fee of ₹0 that is not billable (0 is a real amount)", () => {
    expect(clientFeeHint(row({ stage: "DROPPED", clientFeePaise: 0, billable: false }))).toBe("Not billable");
  });
  it("shows no payout as a dash, never ₹0 (T-2484: null with no live incentive)", () => {
    expect(lineupCells(row({ payoutPaise: null })).payout).toBe(DASH);
    expect(lineupCells(row({ payoutPaise: 0 })).payout).toBe("₹0");
  });
});

describe("monthly slab payout (T-2505, D-22505)", () => {
  it("says In monthly slab for a joining a slab counts, with no amount of its own", () => {
    const slab = row({ stage: "JOINED", payoutPaise: null, inMonthlySlab: true });
    expect(paidByMonthlySlab(slab)).toBe(true);
    expect(lineupCells(slab).payout).toBe("In monthly slab");
  });
  it("keeps the dash with no slab, and a real amount (even ₹0) over the slab text", () => {
    expect(lineupCells(row({ payoutPaise: null, inMonthlySlab: false })).payout).toBe(DASH);
    expect(lineupCells(row({ payoutPaise: 250000, inMonthlySlab: true })).payout).toBe("₹2,500");
    expect(lineupCells(row({ payoutPaise: 0, inMonthlySlab: true })).payout).toBe("₹0");
  });
});

describe("outcomeChoices (T-2479, D-22479)", () => {
  it("leaves Selected and Rejected out of a Recruiter's and a Team Lead's choices (T-2516, D-22516a)", () => {
    for (const role of ["RECRUITER", "TL"] as const) {
      const { choices } = outcomeChoices(role, null);
      expect(choices).not.toContain("SELECTED");
      expect(choices).not.toContain("REJECTED");
      expect(choices).toHaveLength(6);
    }
  });

  it("offers all eight to the Owner and a Manager", () => {
    for (const role of ["BOSS", "MANAGER"] as const) {
      expect(outcomeChoices(role, null).choices).toHaveLength(8);
      expect(outcomeChoices(role, null).choices).toContain("SELECTED");
    }
  });

  it("starts on the row's outcome when the role may pick it, else HR select", () => {
    expect(outcomeChoices("RECRUITER", "SHORTLISTED").initial).toBe("SHORTLISTED");
    expect(outcomeChoices("RECRUITER", "SELECTED").initial).toBe("HR_SELECT");
    expect(outcomeChoices("RECRUITER", null).initial).toBe("HR_SELECT");
    expect(outcomeChoices("MANAGER", "REJECTED").initial).toBe("REJECTED");
  });
});

describe("lineupsQuery (T-2480)", () => {
  const filters = (over: Partial<LineupFilters> = {}): LineupFilters => ({ q: "", outcome: null, client: null, stage: null, billed: null, label: null, page: 1, pageSize: 25, ...over });

  it("sends only the page with no filter", () => {
    expect(lineupsQuery(filters(), "RECRUITER")).toEqual({
      q: undefined,
      postInterviewStatus: undefined,
      clientId: undefined,
      stage: undefined,
      label: undefined,
      billed: undefined,
      page: 1,
      pageSize: 25,
    });
  });

  it("passes the search, client, outcome and a Lineups stage", () => {
    expect(lineupsQuery(filters({ q: "Deepa", client: "cli-1", outcome: "HR_SELECT", stage: "JOINED", page: 3 }), "TL")).toMatchObject({
      q: "Deepa",
      clientId: "cli-1",
      postInterviewStatus: "HR_SELECT",
      stage: "JOINED",
      page: 3,
    });
  });

  it("drops an outcome or a stage outside its list", () => {
    const query = lineupsQuery(filters({ outcome: "NOPE", stage: "SOURCED" }), "BOSS");
    expect(query.postInterviewStatus).toBeUndefined();
    expect(query.stage).toBeUndefined();
  });

  it("sends a known label for every role and drops an unknown one (T-2505)", () => {
    for (const role of ["BOSS", "MANAGER", "TL", "RECRUITER"] as const) {
      expect(lineupsQuery(filters({ label: "NOT_INTERESTED" }), role).label).toBe("NOT_INTERESTED");
      expect(lineupsQuery(filters({ label: "REPLACEMENT" }), role).label).toBe("REPLACEMENT");
      expect(lineupsQuery(filters({ label: "BILLED" }), role).label).toBeUndefined();
    }
  });

  it("sends Billed as a boolean for the Owner and Managers", () => {
    for (const role of ["BOSS", "MANAGER"] as const) {
      expect(lineupsQuery(filters({ billed: "true" }), role).billed).toBe(true);
      expect(lineupsQuery(filters({ billed: "false" }), role).billed).toBe(false);
      expect(lineupsQuery(filters({ billed: "yes" }), role).billed).toBeUndefined();
    }
  });

  it("never sends Billed for a TL or Recruiter", () => {
    for (const role of ["TL", "RECRUITER"] as const) {
      expect(lineupsQuery(filters({ billed: "true" }), role).billed).toBeUndefined();
    }
  });
});
