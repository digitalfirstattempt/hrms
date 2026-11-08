import { describe, expect, it } from "vitest";
import type { PayrollRun } from "./queries";
import { canRun, runSummary } from "./run-payroll";

const RUN: PayrollRun = {
  month: "2026-10",
  weekStart: null,
  created: 2,
  alreadyGenerated: 0,
  missingSalary: 0,
  negativeNet: 0,
  negativeNetPeople: [],
  settled: 0,
  settledPeople: [],
  grossPaise: 0,
  earningsPaise: 0,
  unpaidLeavePaise: 0,
  employerContributionsPaise: 0,
  agencyCostPaise: 0,
};

describe("runSummary", () => {
  it("names the month for a monthly run and counts the payslips", () => {
    expect(runSummary(RUN)).toBe("Wrote 2 payslips for October 2026.");
    expect(runSummary({ ...RUN, created: 1 })).toBe("Wrote 1 payslip for October 2026.");
  });

  it("names the week by its Monday for a weekly run (T-506), not the month it is filed under", () => {
    expect(runSummary({ ...RUN, month: "2026-12", weekStart: "2026-12-28" })).toBe("Wrote 2 payslips for the week of 28 Dec 2026.");
    expect(runSummary({ ...RUN, weekStart: "2026-10-26", created: 0 })).toBe("No new payslips for the week of 26 Oct 2026.");
  });

  it("says nothing new was written when the run wrote none", () => {
    expect(runSummary({ ...RUN, created: 0, alreadyGenerated: 3 })).toBe("No new payslips for October 2026. 3 already had one.");
  });

  it("adds the agency cost only when something was written and an employer share exists", () => {
    const withShare = { ...RUN, employerContributionsPaise: 100_000, agencyCostPaise: 2_600_000 };
    expect(runSummary(withShare)).toContain("Cost to the agency: ₹26,000");
    expect(runSummary({ ...withShare, created: 0 })).not.toContain("Cost to the agency");
    expect(runSummary({ ...RUN, agencyCostPaise: 2_500_000 })).not.toContain("Cost to the agency");
  });

  it("lists people skipped for a missing salary and for deductions over pay", () => {
    const text = runSummary({ ...RUN, missingSalary: 2, negativeNet: 1, negativeNetPeople: ["Deepa"] });
    expect(text).toContain("2 without a salary were skipped.");
    expect(text).toContain("1 skipped because their deductions are more than their pay and earnings (Deepa).");
    expect(text).toContain("then run again.");
  });

  it("names people skipped for an approved settlement", () => {
    const text = runSummary({ ...RUN, settled: 1, settledPeople: ["Deepa"] });
    expect(text).toContain("1 skipped because their final settlement for this month is approved (Deepa).");
  });

  it('says "and others" when more people were skipped than are named', () => {
    const text = runSummary({ ...RUN, negativeNet: 25, negativeNetPeople: ["Deepa", "Deepa Two"] });
    expect(text).toContain("(Deepa, Deepa Two and others)");
  });
});

describe("canRun (T-506)", () => {
  const base = { weekly: true, month: "2026-10", week: "2026-10-05", today: "2026-10-10" };

  it("lets a weekly run go for a Monday up to today", () => {
    expect(canRun(base)).toBe(true);
    expect(canRun({ ...base, week: "2026-10-05", today: "2026-10-05" })).toBe(true);
  });

  it("holds a weekly run back for a day that is not a Monday, a future Monday or no date", () => {
    expect(canRun({ ...base, week: "2026-10-06" })).toBe(false);
    expect(canRun({ ...base, week: "2026-10-12" })).toBe(false);
    expect(canRun({ ...base, week: "" })).toBe(false);
  });

  it("needs only a month for a monthly run, whatever the week field holds", () => {
    expect(canRun({ ...base, weekly: false, week: "" })).toBe(true);
    expect(canRun({ ...base, weekly: false, month: "" })).toBe(false);
  });
});
