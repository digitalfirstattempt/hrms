import { describe, expect, it } from "vitest";
import { candidateCode, experienceInputToMonths, formatExperience, monthsToExperienceInput } from "./format";

describe("candidateCode", () => {
  it("pads to four digits", () => {
    expect(candidateCode(12)).toBe("CAND-0012");
    expect(candidateCode(12345)).toBe("CAND-12345");
  });
});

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
