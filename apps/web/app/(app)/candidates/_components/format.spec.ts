import { describe, expect, it } from "vitest";
import { experienceFromResume, experienceToMonths, monthsToYearsAndMonths, resumeProblem } from "./format";

describe("experienceToMonths", () => {
  it.each([
    ["", "", null],
    ["2", "", 24],
    ["", "5", 5],
    ["2", "6", 30],
    ["0", "0", 0],
    ["50", "0", 600],
    ["50", "1", undefined],
    ["1.5", "", undefined],
    ["-1", "", undefined],
    ["x", "", undefined],
  ])("%s years %s months → %s", (years, months, expected) => {
    expect(experienceToMonths(years, months)).toBe(expected);
  });
});

describe("monthsToYearsAndMonths", () => {
  it("splits and reads back", () => {
    expect(monthsToYearsAndMonths(null)).toEqual({ years: "", months: "" });
    expect(monthsToYearsAndMonths(30)).toEqual({ years: "2", months: "6" });
    expect(monthsToYearsAndMonths(0)).toEqual({ years: "0", months: "0" });
  });
});

describe("experienceFromResume", () => {
  it("splits the parsed months into empty inputs", () => {
    expect(experienceFromResume(66, "", "")).toEqual({ years: "5", months: "6" });
    expect(experienceFromResume(84, " ", "")).toEqual({ years: "7", months: "0" });
    expect(experienceFromResume(0, "", "")).toEqual({ years: "0", months: "0" });
    expect(experienceFromResume(8, "", "")).toEqual({ years: "0", months: "8" });
  });

  it("fills nothing when the resume gave no figure", () => {
    expect(experienceFromResume(null, "", "")).toBeNull();
  });

  it("never overwrites a typed value", () => {
    expect(experienceFromResume(60, "3", "")).toBeNull();
    expect(experienceFromResume(60, "", "4")).toBeNull();
    expect(experienceFromResume(60, "0", "0")).toBeNull();
  });
});

describe("resumeProblem", () => {
  it("accepts PDF, DOC and DOCX up to 2 MB", () => {
    expect(resumeProblem({ name: "Deepa CV.PDF", size: 1000 })).toBeNull();
    expect(resumeProblem({ name: "cv.docx", size: 2 * 1024 * 1024 })).toBeNull();
  });
  it("refuses other types, empty and large files", () => {
    expect(resumeProblem({ name: "cv.png", size: 1000 })).toMatch(/PDF, DOC or DOCX/);
    expect(resumeProblem({ name: "cv.pdf", size: 0 })).toMatch(/empty/);
    expect(resumeProblem({ name: "cv.pdf", size: 2 * 1024 * 1024 + 1 })).toMatch(/2 MB/);
  });
});
