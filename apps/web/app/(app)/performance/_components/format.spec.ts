import { describe, expect, it } from "vitest";
import { countText, lastMonths, monthChoices, percentOfTarget, pointsText, rankText, targetText } from "./format";

describe("performance format", () => {
  it("measures progress toward a target, capped at 100", () => {
    expect(percentOfTarget(0, 40)).toBe(0);
    expect(percentOfTarget(10, 40)).toBe(25);
    expect(percentOfTarget(1, 3)).toBe(33);
    expect(percentOfTarget(50, 40)).toBe(100);
  });

  it("treats a target of 0 as no target", () => {
    expect(percentOfTarget(5, 0)).toBe(0);
    expect(targetText(5, 0)).toBe("5");
    expect(targetText(12, 40)).toBe("12 of 40");
  });

  it("writes a rank as words", () => {
    expect(rankText(1, 5)).toBe("1st of 5");
    expect(rankText(2, 5)).toBe("2nd of 5");
    expect(rankText(3, 5)).toBe("3rd of 5");
    expect(rankText(4, 5)).toBe("4th of 5");
    expect(rankText(11, 20)).toBe("11th of 20");
    expect(rankText(12, 20)).toBe("12th of 20");
    expect(rankText(21, 30)).toBe("21st of 30");
  });

  it("lists months newest first across a year end", () => {
    expect(lastMonths("2026-02", 4)).toEqual(["2026-02", "2026-01", "2025-12", "2025-11"]);
  });

  it("offers the last months and always the selected one, newest first", () => {
    expect(monthChoices("2026-10", "2026-09", 3)).toEqual(["2026-10", "2026-09", "2026-08"]);
    expect(monthChoices("2026-10", "2025-08", 3)).toEqual(["2026-10", "2026-09", "2026-08", "2025-08"]);
    expect(monthChoices("2026-01", "2024-12", 2)).toEqual(["2026-01", "2025-12", "2024-12"]);
  });

  it("writes the points a score is made of, one per kind in order", () => {
    expect(pointsText({ submission: 1, interview: 2, selection: 5, joining: 10 })).toBe(
      "1 point per submission, 2 per interview, 5 per selection, 10 per joining",
    );
    expect(pointsText({ submission: 0, interview: 1, selection: 0, joining: 3 })).toBe("0 points per submission, 1 per interview, 0 per selection, 3 per joining");
  });

  it("writes a count with its noun in the right number", () => {
    expect(countText(1, "interview")).toBe("1 interview");
    expect(countText(0, "joining")).toBe("0 joinings");
    expect(countText(2, "selection")).toBe("2 selections");
  });
});
