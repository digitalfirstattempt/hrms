import { describe, expect, it } from "vitest";
import {
  INTERVIEW_DETAIL_LABEL,
  INTERVIEW_DETAILS,
  INTERVIEW_MODE_LABEL,
  INTERVIEW_MODES,
  INTERVIEW_RESULT_FILTER_LABEL,
  INTERVIEW_RESULT_FILTERS,
  isInterviewPending,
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

describe("interview pending state (T-2332, FLOW-033)", () => {
  const now = new Date("2026-12-10T10:00:00Z");
  it("is pending only when scheduled, past and without a result", () => {
    expect(isInterviewPending("SCHEDULED", "2026-12-09T10:00:00Z", null, now)).toBe(true);
    expect(isInterviewPending("SCHEDULED", "2026-12-11T10:00:00Z", null, now)).toBe(false);
    expect(isInterviewPending("COMPLETED", "2026-12-09T10:00:00Z", null, now)).toBe(false);
    expect(isInterviewPending("NO_SHOW", "2026-12-09T10:00:00Z", null, now)).toBe(false);
    expect(isInterviewPending("CANCELLED", "2026-12-09T10:00:00Z", null, now)).toBe(false);
    expect(isInterviewPending("SCHEDULED", "2026-12-09T10:00:00Z", "HOLD", now)).toBe(false);
    // A day-only interview waits for its whole day to pass.
    expect(isInterviewPending("SCHEDULED", "2026-12-10T00:00:00Z", null, now, false)).toBe(false);
    expect(isInterviewPending("SCHEDULED", "2026-12-08T18:30:00Z", null, now, false)).toBe(true);
  });
  it("has a label for every result filter", () => {
    for (const f of INTERVIEW_RESULT_FILTERS) expect(INTERVIEW_RESULT_FILTER_LABEL[f]).toBeTruthy();
    expect(INTERVIEW_RESULT_FILTERS).toContain("PENDING");
  });
});
