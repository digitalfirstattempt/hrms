import { describe, expect, it } from "vitest";
import {
  INTERVIEW_DETAIL_LABEL,
  INTERVIEW_DETAILS,
  INTERVIEW_MODE_LABEL,
  INTERVIEW_MODES,
  INTERVIEW_TIME_PATTERN,
  isInterviewDayOnly,
} from "./interviews.js";

describe("interview mode (T-2157, FLOW-031)", () => {
  it("has a label for every mode and tracks the mode as an edited detail", () => {
    expect(Object.keys(INTERVIEW_MODE_LABEL)).toEqual([...INTERVIEW_MODES]);
    expect(Object.keys(INTERVIEW_DETAIL_LABEL)).toEqual([...INTERVIEW_DETAILS]);
    expect(INTERVIEW_DETAILS).toContain("MODE");
  });
});

describe("interview time (T-2157, FLOW-031)", () => {
  it("takes a day alone, or a date-time with a zone offset", () => {
    expect(INTERVIEW_TIME_PATTERN.test("2026-11-25")).toBe(true);
    expect(INTERVIEW_TIME_PATTERN.test("2026-11-25T15:00:00+05:30")).toBe(true);
    expect(INTERVIEW_TIME_PATTERN.test("2026-11-25T09:30:00.000Z")).toBe(true);
    expect(INTERVIEW_TIME_PATTERN.test("2026-11-25T15:00:00")).toBe(false);
    expect(INTERVIEW_TIME_PATTERN.test("25-11-2026")).toBe(false);
  });

  it("knows a day with no time", () => {
    expect(isInterviewDayOnly("2026-11-25")).toBe(true);
    expect(isInterviewDayOnly("2026-11-25T15:00:00+05:30")).toBe(false);
  });
});
