import { afterEach, describe, expect, it, vi } from "vitest";
import {
  formatBusinessDate,
  formatDay,
  formatDayAndTime,
  formatTime,
  isoToKolkataLocal,
  kolkataDay,
  kolkataLocalToIso,
  monthRange,
  todayInKolkata,
} from "./dates";

// 19:00 UTC on 9 Oct is 00:30 on 10 Oct in India: the instant that catches UTC-vs-India mistakes.
const LATE_EVENING_UTC = "2026-10-09T19:00:00.000Z";

afterEach(() => {
  vi.useRealTimers();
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

describe("todayInKolkata", () => {
  it("is the India date, not the UTC date", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(LATE_EVENING_UTC));
    expect(todayInKolkata()).toBe("2026-10-10");
  });
});

describe("kolkataDay", () => {
  it("gives the India day of an instant", () => {
    expect(kolkataDay(LATE_EVENING_UTC)).toBe("2026-10-10");
    expect(kolkataDay("2026-10-09T18:29:59.000Z")).toBe("2026-10-09");
    expect(kolkataDay("2026-10-09T18:30:00.000Z")).toBe("2026-10-10");
  });
});

describe("formatDay, formatTime, formatDayAndTime", () => {
  it("show an instant in India time", () => {
    // ICU's en-IN pattern puts a comma before the year; the doc comment says "Fri, 9 Oct 2026" (T-034).
    expect(formatDay(LATE_EVENING_UTC)).toBe("Sat, 10 Oct, 2026");
    expect(formatTime("2026-10-09T04:30:00.000Z")).toBe("10:00 am");
    expect(formatTime(LATE_EVENING_UTC)).toBe("12:30 am");
    expect(formatDayAndTime("2026-10-09T12:00:00.000Z")).toBe("9 Oct, 5:30 pm");
  });
});

describe("kolkataLocalToIso", () => {
  it("reads a datetime-local value as India wall time", () => {
    expect(kolkataLocalToIso("2026-10-09T10:00")).toBe("2026-10-09T04:30:00.000Z");
    expect(kolkataLocalToIso("2026-10-10T00:30")).toBe(LATE_EVENING_UTC);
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
