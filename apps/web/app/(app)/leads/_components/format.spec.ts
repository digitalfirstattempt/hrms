import { describe, expect, it } from "vitest";
import { experienceInputToMonths, formatPercent, monthsToExperienceInput } from "./format";

describe("experienceInputToMonths", () => {
  it("reads years as whole months", () => {
    expect(experienceInputToMonths("2.5")).toBe(30);
    expect(experienceInputToMonths(" 0 ")).toBe(0);
    expect(experienceInputToMonths("")).toBeNull();
  });

  it("refuses text, negatives and more than 50 years", () => {
    expect(experienceInputToMonths("two")).toBeUndefined();
    expect(experienceInputToMonths("-1")).toBeUndefined();
    expect(experienceInputToMonths("50.1")).toBeUndefined();
    expect(experienceInputToMonths("50")).toBe(600);
  });

  it("reads back every month count it shows", () => {
    for (let months = 0; months <= 600; months++) {
      expect(experienceInputToMonths(monthsToExperienceInput(months))).toBe(months);
    }
    expect(monthsToExperienceInput(null)).toBe("");
  });
});

describe("formatPercent", () => {
  it("prints one decimal like Reports, and a dash when there were no submissions", () => {
    expect(formatPercent(33.3)).toBe("33.3%");
    expect(formatPercent(50)).toBe("50.0%");
    expect(formatPercent(0)).toBe("0.0%");
    expect(formatPercent(null)).toBe("—");
  });
});
