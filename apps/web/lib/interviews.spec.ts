import { describe, expect, it, vi } from "vitest";
import { lineupSheetQuery, totalQuery } from "./interviews";

// The API client needs NEXT_PUBLIC_API_URL at import; nothing here calls it.
vi.mock("@/lib/api/client", () => ({ api: {} }));

describe("totalQuery", () => {
  it("asks for one row of page 1, so a count never reads a list", () => {
    expect(totalQuery({ when: "TODAY" })).toEqual({ when: "TODAY", page: 1, pageSize: 1 });
    expect(totalQuery({})).toEqual({ page: 1, pageSize: 1 });
  });

  it("keeps every filter of the count", () => {
    expect(totalQuery({ result: "PENDING", q: "deepa", outcome: "SELECTED" })).toEqual({ result: "PENDING", q: "deepa", outcome: "SELECTED", page: 1, pageSize: 1 });
    expect(totalQuery({ status: "NO_SHOW" })).toEqual({ status: "NO_SHOW", page: 1, pageSize: 1 });
  });

  it("keeps the attendance phase, the Interviews tab and the post-interview outcome (T-2469, T-2470)", () => {
    expect(totalQuery({ when: "PAST", phase: "PRE_ATTENDANCE", preAttendance: "RESCHEDULED" })).toEqual({
      when: "PAST",
      phase: "PRE_ATTENDANCE",
      preAttendance: "RESCHEDULED",
      page: 1,
      pageSize: 1,
    });
    expect(totalQuery({ postInterviewStatus: "HR_SELECT" })).toEqual({ postInterviewStatus: "HR_SELECT", page: 1, pageSize: 1 });
  });
});

describe("lineupSheetQuery (T-2469)", () => {
  it("reads the kind and the days, and no outcome key when none is chosen", () => {
    expect(lineupSheetQuery("FRESH", "2026-12-07", "2026-12-13", 2, 20)).toEqual({ lineup: "FRESH", from: "2026-12-07", to: "2026-12-13", page: 2, pageSize: 20 });
    expect("postInterviewStatus" in lineupSheetQuery("FRESH", "2026-12-07", "2026-12-07", 1, 20, undefined)).toBe(false);
  });

  it("narrows the sheet to one post-interview outcome", () => {
    expect(lineupSheetQuery("RESCHEDULED", "2026-12-07", "2026-12-07", 1, 20, "SHARED_WITH_CLIENT")).toEqual({
      lineup: "RESCHEDULED",
      from: "2026-12-07",
      to: "2026-12-07",
      page: 1,
      pageSize: 20,
      postInterviewStatus: "SHARED_WITH_CLIENT",
    });
  });
});
