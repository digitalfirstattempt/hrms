import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  formatTimeOrDate,
  daysInRange,
  ageInDays,
  currentMonthInIndia,
  formatBusinessDate,
  formatAge,
  formatBusinessDay,
  formatDateTime,
  formatDateTimeWithYear,
  formatDay,
  formatMonth,
  shortMonth,
  formatTime,
  isDay,
  isMonday,
  mondayOf,
  shiftDay,
  shiftMonth,
  isoToKolkataLocal,
  kolkataDay,
  kolkataLocalToIso,
  monthRange,
  todayInIndia,
  hourInIndia,
  formatInterviewWhen,
  interviewTimeValue,
  dayOnlyInterview,
  formatRelativeTime,
  dueText,
} from "./datetime";

// A date of another year prints its year (T-2508), so these 2026 dates need a 2026 clock.
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-01T06:00:00Z"));
});
afterEach(() => {
  vi.useRealTimers();
});

describe("formatRelativeTime (T-2387, PT-14)", () => {
  const now = new Date("2026-11-27T10:00:00Z");
  const before = (ms: number) => new Date(now.getTime() - ms).toISOString();

  it("is just now under a minute, at the same instant and for a time ahead of the clock", () => {
    expect(formatRelativeTime(now.toISOString(), now)).toBe("just now");
    expect(formatRelativeTime(before(59_999), now)).toBe("just now");
    expect(formatRelativeTime(before(-5 * 60_000), now)).toBe("just now");
  });

  it("counts whole minutes from one minute, singular for one", () => {
    expect(formatRelativeTime(before(60_000), now)).toBe("1 minute ago");
    expect(formatRelativeTime(before(4 * 60_000 + 59_000), now)).toBe("4 minutes ago");
    expect(formatRelativeTime(before(60 * 60_000 - 1), now)).toBe("59 minutes ago");
  });

  it("counts whole hours from one hour", () => {
    expect(formatRelativeTime(before(3_600_000), now)).toBe("1 hour ago");
    expect(formatRelativeTime(before(2 * 3_600_000), now)).toBe("2 hours ago");
    expect(formatRelativeTime(before(24 * 3_600_000 - 1), now)).toBe("23 hours ago");
  });

  it("counts whole days from one day up to six", () => {
    expect(formatRelativeTime(before(86_400_000), now)).toBe("1 day ago");
    expect(formatRelativeTime(before(3 * 86_400_000), now)).toBe("3 days ago");
    expect(formatRelativeTime(before(7 * 86_400_000 - 1), now)).toBe("6 days ago");
  });

  it("shows the India date and time from a week on, not the UTC one", () => {
    // 2026-11-19 20:00 UTC is 20 Nov, 1:30 am in India.
    expect(formatRelativeTime("2026-11-19T20:00:00Z", now)).toBe(formatDateTime("2026-11-19T20:00:00Z"));
    expect(formatRelativeTime("2026-11-19T20:00:00Z", now)).toMatch(/^20 Nov, 1:30\sam$/);
    expect(formatRelativeTime(before(7 * 86_400_000), now)).toBe(formatDateTime(before(7 * 86_400_000)));
  });

  it("measures elapsed time, so an India midnight in between does not make it a day", () => {
    // 18:00 UTC is 11:30 pm India; 19:00 UTC is 12:30 am the next India day: still one hour.
    expect(formatRelativeTime("2026-11-26T18:00:00Z", new Date("2026-11-26T19:00:00Z"))).toBe("1 hour ago");
  });

  it("uses the clock when no now is given", () => {
    vi.useFakeTimers();
    vi.setSystemTime(now);
    try {
      expect(formatRelativeTime(before(4 * 60_000))).toBe("4 minutes ago");
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("dayOnlyInterview (T-2241)", () => {
  it("names the day of a day-only interview's clock and nothing for a timed one or a stage clock", () => {
    expect(dayOnlyInterview({ interviewAt: "2026-10-09T18:30:00.000Z", timeSet: false })).toBe(formatInterviewWhen("2026-10-09T18:30:00.000Z", false));
    expect(dayOnlyInterview({ interviewAt: "2026-10-09T18:30:00.000Z", timeSet: false })).toContain("10 Oct");
    expect(dayOnlyInterview({ interviewAt: "2026-10-09T19:00:00.000Z", timeSet: true })).toBeNull();
    expect(dayOnlyInterview({ interviewAt: null, timeSet: true })).toBeNull();
  });
});

describe("interviewTimeValue and formatInterviewWhen (T-2157)", () => {
  it("sends the day alone without a time, else the India wall time as an instant", () => {
    expect(interviewTimeValue("2026-10-10", "")).toBe("2026-10-10");
    expect(interviewTimeValue("2026-10-10", "00:30")).toBe("2026-10-09T19:00:00.000Z");
  });

  it("shows the India day with no time for a day-only interview", () => {
    // The start of 10 Oct in India is 18:30 UTC on 9 Oct.
    expect(formatInterviewWhen("2026-10-09T18:30:00.000Z", false)).toBe(`${formatDay("2026-10-09T18:30:00.000Z")} (time not set)`);
    expect(formatInterviewWhen("2026-10-09T18:30:00.000Z", false)).toContain("10 Oct");
    expect(formatInterviewWhen("2026-10-09T19:00:00.000Z", true)).toBe(formatDateTime("2026-10-09T19:00:00.000Z"));
    expect(formatInterviewWhen("2026-10-09T19:00:00.000Z", true, true)).toBe(formatDateTimeWithYear("2026-10-09T19:00:00.000Z"));
    expect(formatInterviewWhen("2026-10-09T18:30:00.000Z", false, true)).toBe(formatInterviewWhen("2026-10-09T18:30:00.000Z", false));
  });
});

// 19:00 UTC on 9 Oct is 00:30 on 10 Oct in India: the instant that catches UTC-vs-India mistakes.
const LATE_EVENING_UTC = "2026-10-09T19:00:00.000Z";

afterEach(() => {
  vi.useRealTimers();
});

describe("formatDateTime", () => {
  it("adds the year when it is not this India year (T-2508)", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    // 19:00 UTC on 31 Dec is already 1 Jan 2027 in India.
    vi.setSystemTime(new Date("2026-12-31T19:00:00.000Z"));
    expect(formatDateTime("2026-12-31T18:00:00.000Z")).toBe("31 Dec 2026, 11:30 pm");
    expect(formatDateTime("2026-12-31T18:30:00.000Z")).toBe("1 Jan, 12:00 am");
    vi.setSystemTime(new Date("2026-12-31T18:00:00.000Z"));
    expect(formatDateTime("2026-12-31T18:00:00.000Z")).toBe("31 Dec, 11:30 pm");
    expect(formatDateTime("2027-01-05T06:00:00.000Z")).toBe("5 Jan 2027, 11:30 am");
  });

  it("shows an instant in India time", () => {
    expect(formatDateTime("2026-10-09T12:00:00.000Z")).toBe("9 Oct, 5:30 pm");
    // 19:00 UTC is already the next day in India.
    expect(formatDateTime(LATE_EVENING_UTC)).toBe("10 Oct, 12:30 am");
  });
});

describe("formatDateTimeWithYear", () => {
  it("shows an instant in India time with the year", () => {
    expect(formatDateTimeWithYear("2026-10-09T07:00:00.000Z")).toBe("9 Oct 2026, 12:30 pm");
    expect(formatDateTimeWithYear(LATE_EVENING_UTC)).toBe("10 Oct 2026, 12:30 am");
  });
});

describe("dueText (T-2496)", () => {
  it.each([
    [10, "Due in 10 days"],
    [1, "Due in 1 day"],
    [0, "Due today"],
    [-1, "Overdue by 1 day"],
    [-3, "Overdue by 3 days"],
  ])("says %i days left as %s", (days, text) => {
    expect(dueText(days)).toBe(text);
  });

  it("is null with no due day", () => {
    expect(dueText(null)).toBeNull();
    expect(dueText(undefined)).toBeNull();
  });
});

describe("formatBusinessDate", () => {
  it("shows a business date with no time zone shift", () => {
    expect(formatBusinessDate("2026-10-09")).toBe("9 Oct 2026");
    expect(formatBusinessDate("2026-01-01")).toBe("1 Jan 2026");
  });

  it("shows a dash for no date", () => {
    expect(formatBusinessDate(null)).toBe("—");
  });
});

describe("formatBusinessDay", () => {
  it("shows a business date with its weekday and no time zone shift", () => {
    // ICU's en-IN pattern puts a comma before the year (T-034).
    expect(formatBusinessDay("2026-10-09")).toBe("Fri, 9 Oct, 2026");
    expect(formatBusinessDay("2026-01-01")).toBe("Thu, 1 Jan, 2026");
  });
});

describe("todayInIndia", () => {
  it("is the India date, not the UTC date", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-10-09T18:29:59.000Z"));
    expect(todayInIndia()).toBe("2026-10-09");
    vi.setSystemTime(new Date("2026-10-09T18:30:00.000Z"));
    expect(todayInIndia()).toBe("2026-10-10");
  });
});

describe("hourInIndia", () => {
  it("is the India hour, not the UTC hour", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-10-09T18:29:59.000Z"));
    expect(hourInIndia()).toBe(23);
    vi.setSystemTime(new Date("2026-10-09T18:30:00.000Z"));
    expect(hourInIndia()).toBe(0);
    vi.setSystemTime(new Date("2026-10-09T06:30:00.000Z"));
    expect(hourInIndia()).toBe(12);
  });
});

describe("currentMonthInIndia", () => {
  it("is the India month, not the UTC month", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-10-31T19:00:00.000Z"));
    expect(currentMonthInIndia()).toBe("2026-11");
  });
});

describe("shortMonth", () => {
  it("names the month alone, first and last of a year", () => {
    expect(shortMonth("2026-12")).toBe("Dec");
    expect(shortMonth("2027-01")).toBe("Jan");
  });
});

describe("formatMonth", () => {
  it("writes a month as a label", () => {
    expect(formatMonth("2026-10")).toBe("October 2026");
    expect(formatMonth("2027-01")).toBe("January 2027");
  });
});

describe("kolkataDay", () => {
  it("gives the India day of an instant", () => {
    expect(kolkataDay(LATE_EVENING_UTC)).toBe("2026-10-10");
    expect(kolkataDay("2026-10-09T18:29:59.000Z")).toBe("2026-10-09");
    expect(kolkataDay("2026-10-09T18:30:00.000Z")).toBe("2026-10-10");
  });
});

describe("formatDay and formatTime", () => {
  it("show an instant in India time", () => {
    // ICU's en-IN pattern puts a comma before the year (T-034).
    expect(formatDay(LATE_EVENING_UTC)).toBe("Sat, 10 Oct, 2026");
    expect(formatTime("2026-10-09T04:30:00.000Z")).toBe("10:00 am");
    expect(formatTime(LATE_EVENING_UTC)).toBe("12:30 am");
  });
});

describe("ageInDays and formatAge", () => {
  it("counts India days, not 24-hour spans", () => {
    // 19:00 UTC on 9 Oct is already 10 Oct in India.
    expect(ageInDays(LATE_EVENING_UTC, "2026-10-10")).toBe(0);
    expect(ageInDays(LATE_EVENING_UTC, "2026-10-11")).toBe(1);
    expect(ageInDays("2026-10-09T04:30:00.000Z", "2026-10-21")).toBe(12);
  });

  it("counts to today in India by default and never goes below zero", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-10-12T19:00:00.000Z"));
    expect(ageInDays("2026-10-09T04:30:00.000Z")).toBe(4);
    expect(ageInDays("2026-10-20T04:30:00.000Z")).toBe(0);
  });

  it("writes an age as a short phrase", () => {
    expect(formatAge(0)).toBe("Today");
    expect(formatAge(1)).toBe("1 day");
    expect(formatAge(12)).toBe("12 days");
  });
});

describe("kolkataLocalToIso", () => {
  it("reads a datetime-local value as India wall time", () => {
    expect(kolkataLocalToIso("2026-10-09T10:00")).toBe("2026-10-09T04:30:00.000Z");
    expect(kolkataLocalToIso("2026-10-10T00:30")).toBe(LATE_EVENING_UTC);
  });
});

describe("isoToKolkataLocal", () => {
  it("writes an instant as India wall time for a datetime-local input", () => {
    expect(isoToKolkataLocal("2026-10-09T04:30:00.000Z")).toBe("2026-10-09T10:00");
    expect(isoToKolkataLocal(LATE_EVENING_UTC)).toBe("2026-10-10T00:30");
  });

  it("round-trips through kolkataLocalToIso", () => {
    for (const local of ["2026-10-09T10:00", "2026-12-31T23:59", "2027-01-01T00:00"]) {
      expect(isoToKolkataLocal(kolkataLocalToIso(local))).toBe(local);
    }
  });
});

describe("monthRange", () => {
  it("is the first and last day of the month, leap years included", () => {
    expect(monthRange("2026-10")).toEqual({ from: "2026-10-01", to: "2026-10-31" });
    expect(monthRange("2026-02")).toEqual({ from: "2026-02-01", to: "2026-02-28" });
    expect(monthRange("2028-02")).toEqual({ from: "2028-02-01", to: "2028-02-29" });
  });

  it("is null for anything that is not YYYY-MM", () => {
    for (const bad of ["", "2026", "2026-13", "2026-00", "2026-1", "2026-10-01"]) {
      expect(monthRange(bad)).toBeNull();
    }
  });
});

describe("shiftMonth", () => {
  it("moves a month across year ends", () => {
    expect(shiftMonth("2026-10", 1)).toBe("2026-11");
    expect(shiftMonth("2026-12", 1)).toBe("2027-01");
    expect(shiftMonth("2026-01", -1)).toBe("2025-12");
    expect(shiftMonth("2026-03", -13)).toBe("2025-02");
  });
});

describe("shiftDay (T-767)", () => {
  it("moves a day across month, year and leap-day ends", () => {
    expect(shiftDay("2026-10-09", 1)).toBe("2026-10-10");
    expect(shiftDay("2026-10-31", 1)).toBe("2026-11-01");
    expect(shiftDay("2026-12-31", 1)).toBe("2027-01-01");
    expect(shiftDay("2028-02-28", 1)).toBe("2028-02-29");
    expect(shiftDay("2026-03-01", -1)).toBe("2026-02-28");
    expect(shiftDay("2026-10-09", 0)).toBe("2026-10-09");
  });
});

describe("mondayOf and isMonday (T-506)", () => {
  it("finds the Monday on or before a day, across a month end", () => {
    expect(mondayOf("2026-10-05")).toBe("2026-10-05");
    expect(mondayOf("2026-10-10")).toBe("2026-10-05");
    expect(mondayOf("2026-10-11")).toBe("2026-10-05");
    expect(mondayOf("2026-10-01")).toBe("2026-09-28");
  });

  it("steps back a whole week from a Sunday and across year ends and leap days", () => {
    expect(mondayOf("2026-10-04")).toBe("2026-09-28");
    expect(mondayOf("2027-01-01")).toBe("2026-12-28");
    expect(mondayOf("2024-03-01")).toBe("2024-02-26");
    expect(mondayOf("2024-02-29")).toBe("2024-02-26");
  });

  it("gives a day that isMonday as the Monday of its own week", () => {
    for (const day of ["2026-10-05", "2026-10-07", "2026-10-11", "2028-02-29"]) {
      const monday = mondayOf(day);
      expect(isMonday(monday)).toBe(true);
      expect(monday <= day).toBe(true);
    }
  });

  it("is false for an empty or partial date, never a Monday by accident", () => {
    expect(isMonday("")).toBe(false);
    expect(isMonday("2026-10")).toBe(false);
    expect(isMonday("not a date")).toBe(false);
  });

  it("tells a Monday from any other day", () => {
    expect(isMonday("2026-10-05")).toBe(true);
    expect(isMonday("2026-10-06")).toBe(false);
    expect(isMonday("2026-10-04")).toBe(false);
  });
});

describe("shiftDay and isDay (T-766)", () => {
  it("moves a day forward and back across month, year and leap-day ends", () => {
    expect(shiftDay("2026-10-26", 6)).toBe("2026-11-01");
    expect(shiftDay("2026-10-26", -7)).toBe("2026-10-19");
    expect(shiftDay("2026-12-28", 7)).toBe("2027-01-04");
    expect(shiftDay("2028-02-28", 1)).toBe("2028-02-29");
    expect(shiftDay("2026-10-26", 0)).toBe("2026-10-26");
  });

  it("accepts only a real YYYY-MM-DD day", () => {
    expect(isDay("2026-10-26")).toBe(true);
    expect(isDay("2028-02-29")).toBe(true);
    expect(isDay("2026-02-29")).toBe(false);
    expect(isDay("2026-02-31")).toBe(false);
    expect(isDay("2026-13-01")).toBe(false);
    expect(isDay("2026-10")).toBe(false);
    expect(isDay("")).toBe(false);
    expect(isDay("not a date")).toBe(false);
  });
});

describe("daysInRange (T-2462)", () => {
  it("counts both ends", () => {
    expect(daysInRange("2026-12-13", "2026-12-13")).toBe(1);
    expect(daysInRange("2026-12-07", "2026-12-13")).toBe(7);
  });

  it("crosses a month and a leap February", () => {
    expect(daysInRange("2026-11-30", "2026-12-06")).toBe(7);
    expect(daysInRange("2028-02-28", "2028-03-01")).toBe(3);
    expect(daysInRange("2026-12-01", "2026-12-31")).toBe(31);
  });

  it("is never below one for a backwards range", () => {
    expect(daysInRange("2026-12-13", "2026-12-01")).toBe(1);
  });
});

describe("formatTimeOrDate", () => {
  afterEach(() => vi.useRealTimers());

  it("shows only the time today in India, and the date with it on any other day", () => {
    vi.useFakeTimers();
    // 00:10 on 23 Dec in India.
    vi.setSystemTime(new Date("2026-12-22T18:40:00.000Z"));
    expect(formatTimeOrDate("2026-12-22T18:35:00.000Z")).toMatch(/^12:05 am$/i);
    expect(formatTimeOrDate("2026-12-22T18:25:00.000Z")).toMatch(/^22 Dec, 11:55 pm$/i);
  });
});
