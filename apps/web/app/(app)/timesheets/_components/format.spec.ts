import { describe, expect, it } from "vitest";
import { expectedDays, hoursToMinutes, minutesLabel, minutesToHours, parseAttendanceCsv } from "./format";

describe("hours", () => {
  it("turns typed hours into minutes", () => {
    expect(hoursToMinutes("")).toBeNull();
    expect(hoursToMinutes("8")).toBe(480);
    expect(hoursToMinutes("7.5")).toBe(450);
    expect(hoursToMinutes("24")).toBe(1440);
  });
  it("refuses text, negatives and more than a day", () => {
    expect(hoursToMinutes("abc")).toBeUndefined();
    expect(hoursToMinutes("-1")).toBeUndefined();
    expect(hoursToMinutes("24.5")).toBeUndefined();
  });
  it("prints minutes both ways", () => {
    expect(minutesLabel(510)).toBe("8h 30m");
    expect(minutesLabel(480)).toBe("8h");
    expect(minutesLabel(45)).toBe("45m");
    expect(minutesToHours(450)).toBe("7.5");
    expect(minutesToHours(null)).toBe("");
  });
});

describe("expectedDays", () => {
  it("cuts the month to the deployment's dates", () => {
    expect(expectedDays("2026-11", "2026-11-28", null)).toEqual(["2026-11-28", "2026-11-29", "2026-11-30"]);
    expect(expectedDays("2026-02", "2025-01-01", null)).toHaveLength(28);
    expect(expectedDays("2026-11", "2026-12-01", null)).toEqual([]);
  });
});

describe("parseAttendanceCsv", () => {
  it("reads keys and labels, with or without a header and hours", () => {
    const { rows, problems } = parseAttendanceCsv("date,status,hours\n2026-11-01,PRESENT,8\n2026-11-02,half day,4.5\n2026-11-03,Week off\n");
    expect(problems).toEqual([]);
    expect(rows).toEqual([
      { day: "2026-11-01", status: "PRESENT", minutes: 480 },
      { day: "2026-11-02", status: "HALF_DAY", minutes: 270 },
      { day: "2026-11-03", status: "WEEK_OFF", minutes: null },
    ]);
  });
  it("names each line it cannot read", () => {
    const { rows, problems } = parseAttendanceCsv("2026-11-01,PRESENT,8\n01/11/2026,PRESENT\n2026-11-03,SICK\n2026-11-04,PRESENT,x\n2026-11-05,ABSENT,2");
    expect(rows).toHaveLength(1);
    expect(problems).toEqual([
      "Line 2: enter the date as YYYY-MM-DD.",
      'Line 3: "SICK" is not a day status.',
      'Line 4: "x" is not a valid number of hours.',
      "Line 5: hours only go with Present or Half day.",
    ]);
  });
});
