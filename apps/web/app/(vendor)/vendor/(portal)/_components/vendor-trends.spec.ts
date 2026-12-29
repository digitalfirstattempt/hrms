import { describe, expect, it } from "vitest";
import { stageRows, trendPeriod, trendPeriodLabel } from "./vendor-trends";

describe("trendPeriod (T-2375d)", () => {
  it("takes 3, 6 and 12 and reads anything else as 6", () => {
    expect(["3", "6", "12"].map(trendPeriod)).toEqual([3, 6, 12]);
    expect(["", "0", "4", "03", "120", "all"].map(trendPeriod)).toEqual([6, 6, 6, 6, 6, 6]);
  });

  it("names a period", () => {
    expect(trendPeriodLabel(12)).toBe("Last 12 months");
  });
});

describe("stageRows (T-2375d)", () => {
  it("prints the words of My submissions and scales each bar to the longest", () => {
    expect(
      stageRows([
        { stage: null, label: null, count: 1 },
        { stage: "INTERESTED", label: "Interested", count: 4 },
        { stage: "SCREENING", label: "Desk check", count: 2 },
      ]),
    ).toEqual([
      { key: "none", label: "Not put forward", count: 1, percent: 25 },
      { key: "INTERESTED", label: "Submitted", count: 4, percent: 100 },
      { key: "SCREENING", label: "Desk check", count: 2, percent: 50 },
    ]);
  });

  it("is empty with no stage", () => {
    expect(stageRows([])).toEqual([]);
  });
});
