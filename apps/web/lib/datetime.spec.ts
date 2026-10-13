import { afterEach, describe, expect, it, vi } from "vitest";
import { formatBusinessDate, formatDateTime, formatDateTimeWithYear, todayInIndia } from "./datetime";

afterEach(() => {
  vi.useRealTimers();
});

describe("formatDateTime", () => {
  it("shows an instant in India time", () => {
    expect(formatDateTime("2026-10-09T12:00:00.000Z")).toBe("9 Oct, 5:30 pm");
    // 19:00 UTC is already the next day in India.
    expect(formatDateTime("2026-10-09T19:00:00.000Z")).toBe("10 Oct, 12:30 am");
  });
});

describe("formatDateTimeWithYear", () => {
  it("shows an instant in India time with the year", () => {
    expect(formatDateTimeWithYear("2026-10-09T07:00:00.000Z")).toBe("9 Oct 2026, 12:30 pm");
    // 19:00 UTC is already the next day in India.
    expect(formatDateTimeWithYear("2026-10-09T19:00:00.000Z")).toBe("10 Oct 2026, 12:30 am");
  });
});

describe("formatBusinessDate", () => {
  it("shows a business date with its weekday and no time zone shift", () => {
    // ICU's en-IN pattern puts a comma before the year; the doc comment says "Fri, 9 Oct 2026" (T-034).
    expect(formatBusinessDate("2026-10-09")).toBe("Fri, 9 Oct, 2026");
    expect(formatBusinessDate("2026-01-01")).toBe("Thu, 1 Jan, 2026");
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
