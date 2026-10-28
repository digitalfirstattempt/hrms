import { describe, expect, it } from "vitest";
import { ALL_JDS_FILE_NAME, experienceToMonths, formatExperienceMonths, jdFileName, noticeLabel } from "./format";

describe("ALL_JDS_FILE_NAME", () => {
  it("is the zip name the API sends in its Content-Disposition, so both sides agree", () => {
    expect(ALL_JDS_FILE_NAME).toBe("Assigned-JDs.zip");
  });
});

describe("jdFileName", () => {
  it("keeps the title, drops characters a file name cannot hold, and adds -JD.txt", () => {
    expect(jdFileName("Sales executive")).toBe("Sales executive-JD.txt");
    expect(jdFileName('QA: "lead"\t?')).toBe("QA lead-JD.txt");
    expect(jdFileName("///")).toBe("Job description-JD.txt");
    expect(jdFileName("x".repeat(300))).toBe(`${"x".repeat(120)}-JD.txt`);
  });
});

describe("experienceToMonths", () => {
  it("adds years and months", () => {
    expect(experienceToMonths("2", "3")).toBe(27);
    expect(experienceToMonths("", "5")).toBe(5);
    expect(experienceToMonths("1", "")).toBe(12);
    expect(experienceToMonths("0", "0")).toBe(0);
  });

  it("is null when both are empty and undefined when it is not a number or too long", () => {
    expect(experienceToMonths("", " ")).toBeNull();
    expect(experienceToMonths("2.5", "")).toBeUndefined();
    expect(experienceToMonths("a", "")).toBeUndefined();
    expect(experienceToMonths("51", "")).toBeUndefined();
    expect(experienceToMonths("50", "")).toBe(600);
  });
});

describe("formatExperienceMonths", () => {
  it("reads like a person would say it", () => {
    expect(formatExperienceMonths(null)).toBeNull();
    expect(formatExperienceMonths(0)).toBe("Fresher");
    expect(formatExperienceMonths(1)).toBe("1 mo");
    expect(formatExperienceMonths(8)).toBe("8 mos");
    expect(formatExperienceMonths(12)).toBe("1 yr");
    expect(formatExperienceMonths(27)).toBe("2 yrs 3 mos");
  });
});

describe("noticeLabel", () => {
  it("names zero days as joining at once", () => {
    expect(noticeLabel(0)).toBe("Can join at once");
    expect(noticeLabel(30)).toBe("30 days");
  });
});
