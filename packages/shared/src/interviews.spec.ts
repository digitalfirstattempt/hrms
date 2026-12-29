import { describe, expect, it } from "vitest";
import {
  INTERVIEW_DETAIL_LABEL,
  INTERVIEW_LIST_STATUSES,
  interviewStatusQuery,
  INTERVIEW_DISPLAY_STATUS_LABEL,
  INTERVIEW_OUTCOMES,
  INTERVIEW_OUTCOME_FILTERS,
  INTERVIEW_OUTCOME_FILTER_LABEL,
  INTERVIEW_OUTCOME_LABEL,
  INTERVIEW_PHASE_STATUSES,
  INTERVIEW_PHASES,
  INTERVIEW_STATUS_LABEL,
  INTERVIEW_STATUSES,
  INTERVIEW_TAB_STATUSES,
  PRE_ATTENDANCE_STATUSES,
  interviewDisplayStatus,
  todaysInterviewsHref,
  INTERVIEW_DETAILS,
  INTERVIEW_MODE_LABEL,
  INTERVIEW_MODES,
  INTERVIEW_RESULT_FILTER_LABEL,
  INTERVIEW_RESULT_FILTERS,
  isInterviewNotRecorded,
  isInterviewPending,
  INTERVIEW_RESULT_SELECTED_LABEL,
  INTERVIEW_TIME_PATTERN,
  isInterviewDayOnly,
} from "./interviews.js";
import { STAGES } from "./stages.js";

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
    expect(isInterviewPending("SCHEDULED", "2026-12-09T10:00:00Z", null, "INTERVIEW_SCHEDULED", now)).toBe(true);
    expect(isInterviewPending("SCHEDULED", "2026-12-11T10:00:00Z", null, "INTERVIEW_SCHEDULED", now)).toBe(false);
    expect(isInterviewPending("COMPLETED", "2026-12-09T10:00:00Z", null, "INTERVIEW_SCHEDULED", now)).toBe(false);
    expect(isInterviewPending("NO_SHOW", "2026-12-09T10:00:00Z", null, "INTERVIEW_SCHEDULED", now)).toBe(false);
    expect(isInterviewPending("CANCELLED", "2026-12-09T10:00:00Z", null, "INTERVIEW_SCHEDULED", now)).toBe(false);
    expect(isInterviewPending("SCHEDULED", "2026-12-09T10:00:00Z", "HOLD", "INTERVIEW_SCHEDULED", now)).toBe(false);
    // A day-only interview waits for its whole day to pass.
    expect(isInterviewPending("SCHEDULED", "2026-12-10T00:00:00Z", null, "INTERVIEW_SCHEDULED", now, false)).toBe(false);
    expect(isInterviewPending("SCHEDULED", "2026-12-08T18:30:00Z", null, "INTERVIEW_SCHEDULED", now, false)).toBe(true);
  });
  it("waits for no result once the candidate joined or was dropped, at every other stage it does (T-2507)", () => {
    for (const stage of STAGES) {
      expect(isInterviewPending("SCHEDULED", "2026-12-09T10:00:00Z", null, stage, now)).toBe(stage !== "JOINED" && stage !== "DROPPED");
    }
  });
  it("is not recorded exactly where a past round would be pending had the candidate not joined or been dropped (T-2508)", () => {
    const past = "2026-12-09T10:00:00Z";
    for (const stage of STAGES) {
      expect(isInterviewNotRecorded("SCHEDULED", past, null, stage, now)).toBe(stage === "JOINED" || stage === "DROPPED");
    }
    expect(isInterviewNotRecorded("SCHEDULED", "2026-12-11T10:00:00Z", null, "DROPPED", now)).toBe(false);
    expect(isInterviewNotRecorded("SCHEDULED", past, "HOLD", "DROPPED", now)).toBe(false);
    expect(isInterviewNotRecorded("NO_SHOW", past, null, "DROPPED", now)).toBe(false);
    expect(isInterviewNotRecorded("SCHEDULED", "2026-12-10T00:00:00Z", null, "DROPPED", now, false)).toBe(false);
  });
  it("names the donut's Selected apart from the round's result (T-2508)", () => {
    expect(INTERVIEW_OUTCOME_LABEL.SELECTED).toBe("Candidate selected");
    expect(INTERVIEW_RESULT_SELECTED_LABEL).toBe("Result: selected");
  });
  it("has a label for every result filter", () => {
    for (const f of INTERVIEW_RESULT_FILTERS) expect(INTERVIEW_RESULT_FILTER_LABEL[f]).toBeTruthy();
    expect(INTERVIEW_RESULT_FILTERS).toContain("PENDING");
  });
});

describe("interview phases and the Interviews tab (T-2470, D-22469)", () => {
  it("reads No show as Not attended", () => {
    expect(INTERVIEW_STATUS_LABEL.NO_SHOW).toBe("Not attended");
    expect(INTERVIEW_DISPLAY_STATUS_LABEL.NO_SHOW).toBe("Not attended");
    expect(INTERVIEW_OUTCOME_LABEL.NO_SHOW).toBe("Not attended");
  });

  it("adds ALL to the donut segments for the dashboard's Interviews today link (T-2507)", () => {
    expect([...INTERVIEW_OUTCOME_FILTERS]).toEqual([...INTERVIEW_OUTCOMES, "ALL"]);
    expect(INTERVIEW_OUTCOME_FILTER_LABEL.ALL).toBe("All except cancelled");
    expect(todaysInterviewsHref()).toBe("/interviews?when=TODAY&outcome=ALL");
    expect(todaysInterviewsHref("NO_SHOW")).toBe("/interviews?when=TODAY&outcome=NO_SHOW");
  });

  it("splits the statuses into before and after attendance, Cancelled in neither", () => {
    expect([...INTERVIEW_PHASES]).toEqual(["PRE_ATTENDANCE", "ATTENDED"]);
    expect(INTERVIEW_PHASE_STATUSES.PRE_ATTENDANCE).toEqual(["SCHEDULED", "NO_SHOW"]);
    expect(INTERVIEW_PHASE_STATUSES.ATTENDED).toEqual(["COMPLETED"]);
    const phased = INTERVIEW_PHASES.flatMap((p) => INTERVIEW_PHASE_STATUSES[p]);
    expect(INTERVIEW_STATUSES.filter((s) => !phased.includes(s))).toEqual(["CANCELLED"]);
  });

  it("lists Scheduled, Rescheduled and Not attended on the Interviews tab, each labelled", () => {
    expect([...PRE_ATTENDANCE_STATUSES]).toEqual(["SCHEDULED", "RESCHEDULED", "NO_SHOW"]);
    expect(PRE_ATTENDANCE_STATUSES.map((s) => INTERVIEW_DISPLAY_STATUS_LABEL[s])).toEqual(["Scheduled", "Rescheduled", "Not attended"]);
  });

  it("adds Cancelled as the last tab of Interviews, outside the pre-attendance phase (T-2560)", () => {
    expect([...INTERVIEW_TAB_STATUSES]).toEqual([...PRE_ATTENDANCE_STATUSES, "CANCELLED"]);
    expect(INTERVIEW_DISPLAY_STATUS_LABEL.CANCELLED).toBe("Cancelled");
    expect(INTERVIEW_PHASE_STATUSES.PRE_ATTENDANCE).not.toContain("CANCELLED");
  });

  it("reads a Scheduled round moved at least once as Rescheduled, anything else as its status", () => {
    expect(interviewDisplayStatus("SCHEDULED", 0)).toBe("SCHEDULED");
    expect(interviewDisplayStatus("SCHEDULED", 1)).toBe("RESCHEDULED");
    expect(interviewDisplayStatus("SCHEDULED", 5)).toBe("RESCHEDULED");
    expect(interviewDisplayStatus("NO_SHOW", 2)).toBe("NO_SHOW");
    expect(interviewDisplayStatus("COMPLETED", 1)).toBe("COMPLETED");
    expect(interviewDisplayStatus("CANCELLED", 1)).toBe("CANCELLED");
  });
});

describe("interviewStatusQuery (T-2470)", () => {
  it.each(["UPCOMING", "PAST"] as const)("reads All of %s as the rounds before attendance", (when) => {
    expect(interviewStatusQuery(undefined, when)).toEqual({ phase: "PRE_ATTENDANCE" });
  });

  it("reads All of Today as every round not cancelled, completed ones included, as the Today card counts them (T-2508)", () => {
    expect(interviewStatusQuery(undefined, "TODAY")).toEqual({ outcome: "ALL" });
  });

  it("keeps the dashboard outcome on All, with no phase, whatever the time choice (T-2507)", () => {
    expect(interviewStatusQuery(undefined, "TODAY", "SELECTED")).toEqual({ outcome: "SELECTED" });
    expect(interviewStatusQuery(undefined, "PAST", "SELECTED")).toEqual({ outcome: "SELECTED" });
    expect(interviewStatusQuery("NO_SHOW", "TODAY", "ALL")).toEqual({ phase: "PRE_ATTENDANCE", preAttendance: "NO_SHOW" });
  });

  it.each(["SCHEDULED", "RESCHEDULED", "NO_SHOW"] as const)("sends the tab %s as preAttendance, inside the phase", (status) => {
    expect(interviewStatusQuery(status, "TODAY")).toEqual({ phase: "PRE_ATTENDANCE", preAttendance: status });
  });

  it("keeps Pending inside the phase: it is a Scheduled round", () => {
    expect(interviewStatusQuery("PENDING", "PAST")).toEqual({ phase: "PRE_ATTENDANCE", result: "PENDING" });
  });

  it("sends the tab Cancelled as preAttendance without the phase, which holds no cancelled round (T-2560)", () => {
    for (const when of ["TODAY", "UPCOMING", "PAST"] as const) {
      expect(interviewStatusQuery("CANCELLED", when)).toEqual({ preAttendance: "CANCELLED" });
    }
  });

  it("sends the off-tab status Completed as status, without the phase", () => {
    expect(interviewStatusQuery("COMPLETED", "PAST")).toEqual({ status: "COMPLETED" });
  });

  it.each(["SELECTED", "REJECTED", "NOT_INTERESTED", "HOLD"] as const)("sends the off-tab result %s as result, without the phase", (result) => {
    expect(interviewStatusQuery(result, "PAST")).toEqual({ result });
  });

  it("reads All with no time choice as the rounds before attendance", () => {
    expect(interviewStatusQuery(undefined)).toEqual({ phase: "PRE_ATTENDANCE" });
  });

  it("knows every status once: the tabs, Completed and each result", () => {
    expect([...INTERVIEW_LIST_STATUSES]).toEqual(["SCHEDULED", "RESCHEDULED", "NO_SHOW", "CANCELLED", "COMPLETED", "SELECTED", "REJECTED", "NOT_INTERESTED", "HOLD", "PENDING"]);
    expect(new Set(INTERVIEW_LIST_STATUSES).size).toBe(INTERVIEW_LIST_STATUSES.length);
  });
});
