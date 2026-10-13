import { describe, expect, it } from "vitest";
import { formatExperience, MAX_EXPERIENCE_MONTHS, roundedYears } from "./experience";

describe("formatExperience", () => {
  it.each([
    [null, null],
    [0, "Fresher"],
    [1, "1 mo"],
    [8, "8 mos"],
    [12, "1 yr"],
    [30, "2.5 yrs"],
    [13, "1.1 yrs"],
  ])("%s months → %s", (months, text) => {
    expect(formatExperience(months)).toBe(text);
  });
});

describe("roundedYears", () => {
  it("rounds to the digits asked for and drops trailing zeros", () => {
    expect(roundedYears(30, 1)).toBe("2.5");
    expect(roundedYears(13, 1)).toBe("1.1");
    expect(roundedYears(13, 2)).toBe("1.08");
    expect(roundedYears(24, 2)).toBe("2");
  });
});

describe("MAX_EXPERIENCE_MONTHS", () => {
  it("is 50 years", () => {
    expect(MAX_EXPERIENCE_MONTHS).toBe(50 * 12);
  });
});
