import { afterEach, describe, expect, it, vi } from "vitest";
import { expectedDays, fillEmptyDays, hoursToMinutes, minutesLabel, minutesToHours, parseAttendanceCsv } from "./format";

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

describe("fillEmptyDays (T-2501)", () => {
  const empty = (days: string[]) => Object.fromEntries(days.map((day) => [day, { status: "" as const, hours: "" }]));
  const present = { status: "PRESENT", hours: "8" };
  const blank = { status: "", hours: "" };

  afterEach(() => {
    vi.useRealTimers();
  });

  it("fills every empty day of a month that is over and keeps the days already set", () => {
    const days = expectedDays("2026-11", "2026-11-27", null);
    const rows = { ...empty(days), "2026-11-28": { status: "HOLIDAY" as const, hours: "" }, "2026-11-29": { status: "PRESENT" as const, hours: "7.5" } };
    expect(fillEmptyDays(rows, days, "2026-12-17")).toEqual({
      "2026-11-27": present,
      "2026-11-28": { status: "HOLIDAY", hours: "" },
      "2026-11-29": { status: "PRESENT", hours: "7.5" },
      "2026-11-30": present,
    });
  });

  it("fills the current month up to today and leaves tomorrow empty", () => {
    const days = expectedDays("2026-12", "2026-12-15", "2026-12-19");
    expect(fillEmptyDays(empty(days), days, "2026-12-17")).toEqual({
      "2026-12-15": present,
      "2026-12-16": present,
      "2026-12-17": present,
      "2026-12-18": blank,
      "2026-12-19": blank,
    });
  });

  it("fills nothing in a month that has not started, and keeps a Week off set ahead", () => {
    const days = expectedDays("2027-01", "2026-12-01", "2027-01-03");
    const rows = { ...empty(days), "2027-01-03": { status: "WEEK_OFF" as const, hours: "" } };
    expect(fillEmptyDays(rows, days, "2026-12-17")).toEqual({ "2027-01-01": blank, "2027-01-02": blank, "2027-01-03": { status: "WEEK_OFF", hours: "" } });
  });

  it("takes today in India, not in UTC", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-17T19:00:00Z")); // 18 Dec, 00:30 in India
    const days = expectedDays("2026-12", "2026-12-17", "2026-12-19");
    expect(fillEmptyDays(empty(days), days)).toEqual({ "2026-12-17": present, "2026-12-18": present, "2026-12-19": blank });
  });

  it("takes the India day across a year end", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-31T19:00:00Z")); // 1 Jan 2027, 00:30 in India
    const days = expectedDays("2027-01", "2026-12-01", "2027-01-02");
    expect(fillEmptyDays(empty(days), days)).toEqual({ "2027-01-01": present, "2027-01-02": blank });
  });

  it("treats a day missing from the rows as empty and returns nothing for no days", () => {
    expect(fillEmptyDays({}, ["2026-12-01"], "2026-12-17")).toEqual({ "2026-12-01": present });
    expect(fillEmptyDays(empty(["2026-12-01"]), [], "2026-12-17")).toEqual({});
  });
});
