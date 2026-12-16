import { describe, expect, it } from "vitest";
import {
  DASH,
  clientPosition,
  dash,
  daysText,
  feeTotalText,
  lineupActions,
  lineupCells,
  lineupColumns,
  lineupLabels,
  outcomeBadges,
  outcomeChoices,
  moneyText,
  referenceOf,
  type LineupRow,
} from "./lineups";

const ME = "6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e";
const OTHER = "7a2d3b5f-1c8e-4d2f-8b66-3e4f5a6b7c8d";

const row = (over: Partial<LineupRow> = {}): LineupRow => ({
  id: "sub-1",
  interviewAt: null,
  updatedAt: "2026-12-10T05:00:00.000Z",
  candidate: { id: "cand-1", code: 7, name: "Deepa", phone: "9876543210", currentLocation: null },
  requirement: { id: "req-1", code: 12, title: "Telecaller", client: { id: "cli-1", name: "Deepa Textiles" } },
  owner: { id: ME, name: "Deepa Rao" },
  vendor: null,
  stage: "SELECTED",
  postInterviewStatus: null,
  postInterviewNote: null,
  joiningDate: null,
  employeeCode: null,
  lastWorkingDay: null,
  referenceRemark: null,
  managerRemark: null,
  payoutPaise: null,
  paymentTermsDays: null,
  ...over,
});

describe("cells", () => {
  it("shows a dash for every missing value", () => {
    const cells = lineupCells(row());
    expect(cells).toMatchObject({
      interview: DASH,
      location: DASH,
      joiningDate: DASH,
      employeeCode: DASH,
      lastWorkingDay: DASH,
      referenceRemark: DASH,
      managerRemark: DASH,
      payout: DASH,
      paymentDays: DASH,
      clientFee: DASH,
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

  it("shows a zero payout and zero days as real values, not dashes", () => {
    expect(moneyText(0)).toBe("₹0");
    expect(daysText(0)).toBe("0 days");
    expect(daysText(1)).toBe("1 day");
    expect(moneyText(undefined)).toBe(DASH);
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
    // A Recruiter's row has no keys at all: nothing is guessed.
    expect(lineupLabels(row())).toEqual([]);
  });

  it("shows the filter fee total only when the API sent one", () => {
    expect(feeTotalText({ clientFeeTotalPaise: 750000 })).toBe("Client fee for this filter: ₹7,500");
    expect(feeTotalText({ clientFeeTotalPaise: 0 })).toBe("Client fee for this filter: ₹0");
    expect(feeTotalText({})).toBeNull();
  });
});

describe("columns by role", () => {
  it("adds the client fee for the Owner and Managers only", () => {
    expect(lineupColumns("BOSS")).toContain("clientFee");
    expect(lineupColumns("MANAGER")).toContain("clientFee");
    expect(lineupColumns("TL")).not.toContain("clientFee");
    expect(lineupColumns("RECRUITER")).not.toContain("clientFee");
  });

  it("keeps the actions last and the payout for everyone", () => {
    for (const role of ["BOSS", "MANAGER", "TL", "RECRUITER"] as const) {
      const columns = lineupColumns(role);
      expect(columns[0]).toBe("candidate");
      expect(columns.at(-1)).toBe("actions");
      expect(columns).toContain("payout");
      expect(columns).toContain("remarks");
    }
  });
});

describe("row actions", () => {
  it("offers Set outcome to every role", () => {
    for (const role of ["BOSS", "MANAGER", "TL", "RECRUITER"] as const) {
      expect(lineupActions(row(), { id: OTHER, role }).setOutcome).toBe(true);
    }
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
    it("keeps Joined and Dropped visible next to a hand-set outcome", () => {
      expect(outcomeBadges(row({ postInterviewStatus: "HR_SELECT", stage: "JOINED" }))).toEqual({ outcome: true, stage: true });
      expect(outcomeBadges(row({ postInterviewStatus: "REJECTED", stage: "DROPPED" }))).toEqual({ outcome: true, stage: true });
    });
  });
});

describe("outcomeChoices (T-2479, D-22479)", () => {
  it("leaves Selected and Rejected out of a Recruiter's choices", () => {
    const { choices } = outcomeChoices("RECRUITER", null);
    expect(choices).not.toContain("SELECTED");
    expect(choices).not.toContain("REJECTED");
    expect(choices).toHaveLength(6);
  });

  it("offers all eight to the Owner, a Manager and a TL", () => {
    for (const role of ["BOSS", "MANAGER", "TL"] as const) {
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
