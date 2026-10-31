import { describe, expect, it } from "vitest";
import { busiestDay, heatLevel, weekColumns, weekdayIndex, type ActivityDay } from "./heatmap";

const month = (first: string, length: number, moves: Record<number, number> = {}): ActivityDay[] =>
  Array.from({ length }, (_, i) => {
    const date = new Date(`${first}T00:00:00Z`);
    date.setUTCDate(date.getUTCDate() + i);
    return { day: date.toISOString().slice(0, 10), moves: moves[i + 1] ?? 0 };
  });

describe("heatLevel", () => {
  it("is 0 for no activity and for a month with none", () => {
    expect(heatLevel(0, 8)).toBe(0);
    expect(heatLevel(0, 0)).toBe(0);
  });

  it("is never 0 for a day with activity, and 4 for the busiest day", () => {
    expect(heatLevel(1, 100)).toBe(1);
    expect(heatLevel(8, 8)).toBe(4);
  });

  it("steps up with the share of the busiest day", () => {
    expect([2, 4, 6, 8].map((n) => heatLevel(n, 8))).toEqual([1, 2, 3, 4]);
  });
});

describe("weekdayIndex", () => {
  it("counts Monday as 0 and Sunday as 6", () => {
    expect(weekdayIndex("2026-10-05")).toBe(0);
    expect(weekdayIndex("2026-10-11")).toBe(6);
  });
});

describe("weekColumns", () => {
  it("pads the first week before the 1st and the last after the last day", () => {
    // 1 Oct 2026 is a Thursday.
    const weeks = weekColumns(month("2026-10-01", 31));
    expect(weeks.every((w) => w.length === 7)).toBe(true);
    expect(weeks[0]?.map((c) => c?.day ?? null)).toEqual([null, null, null, "2026-10-01", "2026-10-02", "2026-10-03", "2026-10-04"]);
    expect(weeks.at(-1)?.at(-1)).toBeNull();
    expect(weeks.flat().filter(Boolean)).toHaveLength(31);
  });

  it("has no padding for a February that starts on Monday", () => {
    // 1 Feb 2027 is a Monday.
    const weeks = weekColumns(month("2027-02-01", 28));
    expect(weeks).toHaveLength(4);
    expect(weeks.flat().every(Boolean)).toBe(true);
  });

  it("is empty for no days", () => {
    expect(weekColumns([])).toEqual([]);
  });
});

describe("busiestDay", () => {
  it("is the day with the most moves, the earliest on a tie", () => {
    expect(busiestDay(month("2026-10-01", 31, { 4: 3, 9: 7, 20: 7 }))?.day).toBe("2026-10-09");
  });

  it("is null when nothing happened", () => {
    expect(busiestDay(month("2026-10-01", 31))).toBeNull();
  });
});
