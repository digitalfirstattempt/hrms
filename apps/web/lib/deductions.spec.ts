import { describe, expect, it } from "vitest";
import { basisPointsToPercentText, describeRate, percentTextToBasisPoints } from "./deductions";

describe("basisPointsToPercentText", () => {
  it.each([
    [1200, "12"],
    [1250, "12.5"],
    [1275, "12.75"],
    [5, "0.05"],
    [50, "0.5"],
    [10_000, "100"],
  ])("%i → %s", (bp, text) => {
    expect(basisPointsToPercentText(bp)).toBe(text);
  });
});

describe("percentTextToBasisPoints", () => {
  it.each([
    ["12", 1200],
    ["12.5", 1250],
    [" 0.05 ", 5],
    ["100", 10_000],
    ["100.00", 10_000],
  ])("%s → %i", (text, bp) => {
    expect(percentTextToBasisPoints(text)).toBe(bp);
  });

  it.each(["", "0", "0.00", "100.01", "101", "-5", "1.234", "abc", "12%", "1,5"])("refuses %j", (text) => {
    expect(percentTextToBasisPoints(text)).toBeNull();
  });

  it("round-trips every basis point", () => {
    for (let bp = 1; bp <= 10_000; bp += 1) {
      expect(percentTextToBasisPoints(basisPointsToPercentText(bp))).toBe(bp);
    }
  });
});

describe("describeRate", () => {
  it("says a flat amount a month, and a percentage with its cap", () => {
    expect(describeRate("FLAT_PAISE", 20_000, null)).toBe("₹200 a month");
    expect(describeRate("PERCENT_OF_GROSS", 1200, null)).toBe("12% of gross pay");
    expect(describeRate("PERCENT_OF_GROSS", 1200, 180_000)).toBe("12% of gross pay, at most ₹1,800");
  });
});
