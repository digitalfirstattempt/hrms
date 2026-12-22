import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { activityDetail, activityHref, activityTime } from "./activity-format";

// A date of another year prints its year (T-2508), so these 2026 dates need a 2026 clock.
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-01T06:00:00Z"));
});
afterEach(() => {
  vi.useRealTimers();
});

describe("activityDetail", () => {
  it("names both stages of a move, then the requirement", () => {
    expect(activityDetail({ kind: "STAGE_MOVED", fromStage: "SCREENING", toStage: "SELECTED", requirementTitle: "Telecaller" })).toBe(
      "Screening to Selected · Telecaller",
    );
  });

  it("names the first stage of a submission", () => {
    expect(activityDetail({ kind: "SUBMISSION_CREATED", fromStage: null, toStage: "INTERESTED", requirementTitle: "Telecaller" })).toBe(
      "at Interested · Telecaller",
    );
  });

  it("is only the requirement for the other kinds, and empty for a candidate with none", () => {
    expect(activityDetail({ kind: "INTERVIEW_SCHEDULED", fromStage: null, toStage: null, requirementTitle: "Telecaller" })).toBe("Telecaller");
    expect(activityDetail({ kind: "CANDIDATE_ADDED", fromStage: null, toStage: null, requirementTitle: null })).toBe("");
  });
});

describe("activityTime", () => {
  it("shows the time alone for today in India and the day with it for an earlier one", () => {
    expect(activityTime("2026-10-31T12:00:00.000Z", "2026-10-31")).toBe("5:30 pm");
    expect(activityTime("2026-10-30T12:00:00.000Z", "2026-10-31")).toBe("30 Oct, 5:30 pm");
  });

  it("reads the day in India, not UTC", () => {
    expect(activityTime("2026-10-30T19:00:00.000Z", "2026-10-31")).toBe("12:30 am");
  });
});

describe("activityHref", () => {
  it("opens the candidate", () => {
    expect(activityHref({ candidateId: "abc" })).toBe("/candidates?candidate=abc");
  });
});
