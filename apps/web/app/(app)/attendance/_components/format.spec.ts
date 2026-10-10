import { describe, expect, it } from "vitest";
import { dayStatusLabel, formatMinutes, isMonth, lateLabel, leaveCode, mondayOffset, monthLabel, shiftLabel, shiftMonth } from "./format";

describe("attendance format", () => {
  it("writes minutes as hours and minutes", () => {
    expect(formatMinutes(0)).toBe("0m");
    expect(formatMinutes(45)).toBe("45m");
    expect(formatMinutes(510)).toBe("8h 30m");
  });

  it("labels the late mark", () => {
    expect(lateLabel(null)).toBeNull();
    expect(lateLabel(0)).toBe("On time");
    expect(lateLabel(75)).toBe("Late 1h 15m");
  });

  it("labels a shift and a leave code", () => {
    expect(shiftLabel("09:30", "18:30")).toBe("09:30–18:30");
    expect(shiftLabel(null, null)).toBe("No shift");
    expect(leaveCode(7)).toBe("LV-0007");
  });

  it("validates and labels a month", () => {
    expect(isMonth("2026-10")).toBe(true);
    expect(isMonth("2026-13")).toBe(false);
    expect(isMonth("2026-1")).toBe(false);
    expect(isMonth("")).toBe(false);
    expect(monthLabel("2026-10")).toBe("October 2026");
  });

  it("moves a month across year ends", () => {
    expect(shiftMonth("2026-10", 1)).toBe("2026-11");
    expect(shiftMonth("2026-12", 1)).toBe("2027-01");
    expect(shiftMonth("2026-01", -1)).toBe("2025-12");
    expect(shiftMonth("2026-03", -13)).toBe("2025-02");
  });

  it("counts the blank cells before the 1st, Monday first", () => {
    expect(mondayOffset("2026-06")).toBe(0); // 1 June 2026 is a Monday
    expect(mondayOffset("2026-10")).toBe(3); // a Thursday
    expect(mondayOffset("2026-02")).toBe(6); // a Sunday
  });

  it("words a day's status without calling quiet days absent", () => {
    expect(dayStatusLabel({ status: "NOT_CHECKED_IN", future: false })).toBe("No check-in");
    expect(dayStatusLabel({ status: "NOT_CHECKED_IN", future: true })).toBe("Upcoming");
    expect(dayStatusLabel({ status: "CHECKED_OUT", future: false })).toBe("Present");
    expect(dayStatusLabel({ status: "CHECKED_IN", future: false })).toBe("Checked in");
    expect(dayStatusLabel({ status: "ON_LEAVE", future: false })).toBe("On leave");
  });
});
