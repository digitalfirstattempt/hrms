import { describe, expect, it } from "vitest";
import { barPercent, changeLabel, chartScale, formatPaiseCompact, shortMonth } from "./revenue-format";

describe("revenue chart format", () => {
  it("names a month by its first three letters in English", () => {
    expect(shortMonth("2026-10")).toBe("Oct");
    expect(shortMonth("2027-01")).toBe("Jan");
  });

  it("scales bars to the tallest of the months and the target", () => {
    expect(chartScale([100, 400, 200], null)).toBe(400);
    expect(chartScale([100, 400, 200], 1000)).toBe(1000);
    expect(chartScale([0, 0], null)).toBe(0);
    expect(barPercent(200, 400)).toBe(50);
    expect(barPercent(0, 0)).toBe(0);
    expect(barPercent(500, 400)).toBe(100);
  });

  it("words the change against last month", () => {
    expect(changeLabel(12.5)).toBe("12.5% more than last month");
    expect(changeLabel(-25)).toBe("25% less than last month");
    expect(changeLabel(0)).toBe("Same as last month");
    expect(changeLabel(null)).toBe("No revenue last month to compare with");
  });

  it("shortens an amount for a bar label", () => {
    expect(formatPaiseCompact(0)).toBe("₹0");
    expect(formatPaiseCompact(85_000)).toBe("₹850");
    expect(formatPaiseCompact(4_720_000)).toBe("₹47.2K");
    expect(formatPaiseCompact(11_800_000)).toBe("₹1.18 L");
    expect(formatPaiseCompact(23_600_000)).toBe("₹2.36 L");
    expect(formatPaiseCompact(1_500_000_000)).toBe("₹1.5 Cr");
  });
});
