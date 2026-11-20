import { describe, expect, it } from "vitest";
import { balanceLabel, dayStatusLabel, formatLeaveDays, formatMinutes, halfNote, lateLabel, leaveCode, mondayOffset, shiftLabel, halfDayLabel, compOffLabel } from "./format";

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

  it("labels a half day by approved short hours (T-1726) or the threshold (T-2190), and comp-off earned", () => {
    expect(halfDayLabel({ shortfallHalfDay: true, shortDayHalfDay: true })).toBe("Half day: short hours approved");
    expect(halfDayLabel({ shortfallHalfDay: false, shortDayHalfDay: true })).toBe("Half day: under the half-day threshold");
    expect(halfDayLabel({ shortfallHalfDay: false, shortDayHalfDay: false })).toBeNull();
    expect(compOffLabel(0)).toBeNull();
    expect(compOffLabel(0.5)).toBe("Comp-off earned: 0.5 day");
    expect(compOffLabel(1)).toBe("Comp-off earned: 1 day");
  });

  it("labels a shift and a leave code", () => {
    expect(shiftLabel("09:30", "18:30")).toBe("09:30–18:30");
    expect(shiftLabel(null, null)).toBe("No shift");
    expect(leaveCode(7)).toBe("LV-0007");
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

  it("words half days exactly", () => {
    expect(formatLeaveDays(0.5)).toBe("0.5 day");
    expect(formatLeaveDays(1)).toBe("1 day");
    expect(formatLeaveDays(2.5)).toBe("2.5 days");
    expect(halfNote({ startDate: "2026-10-20", endDate: "2026-10-20", startHalf: true, endHalf: false })).toBe(" (half day)");
    expect(halfNote({ startDate: "2026-10-20", endDate: "2026-10-22", startHalf: true, endHalf: false })).toBe(" (first day half)");
    expect(halfNote({ startDate: "2026-10-20", endDate: "2026-10-22", startHalf: true, endHalf: true })).toBe(" (first and last day half)");
    expect(halfNote({ startDate: "2026-10-20", endDate: "2026-10-22", startHalf: false, endHalf: true })).toBe(" (last day half)");
    expect(halfNote({ startDate: "2026-10-20", endDate: "2026-10-22", startHalf: false, endHalf: false })).toBe("");
    expect(dayStatusLabel({ status: "ON_LEAVE", future: false, leaveHalf: true })).toBe("Half-day leave");
  });

  it("formats balance label correctly for all limit variations", () => {
    expect(balanceLabel({ year: 2026, allowanceDays: null, remainingDays: null, leaveType: { paid: true } })).toBe("No yearly limit.");
    expect(balanceLabel({ year: 2026, allowanceDays: null, remainingDays: null, leaveType: { paid: false } })).toBe("Unpaid leave, no yearly limit.");
    expect(balanceLabel({ year: 2026, allowanceDays: 12, remainingDays: 7, leaveType: { paid: true } })).toBe("7 of 12 days left in 2026.");
    expect(balanceLabel({ year: 2026, allowanceDays: 15, remainingDays: 12.5, carriedDays: 3, leaveType: { paid: true } })).toBe("12.5 of 15 days left in 2026 (3 days carried over from 2025).");
    expect(balanceLabel({ year: 2026, allowanceDays: 12, remainingDays: 7, carriedDays: 0, leaveType: { paid: true } })).toBe("7 of 12 days left in 2026.");
  });
});
