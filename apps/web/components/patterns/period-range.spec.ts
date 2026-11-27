import { describe, expect, it } from "vitest";
import { PERIODS, PERIOD_LABEL, parsePeriod, periodRange } from "./period-range";

describe("parsePeriod", () => {
  it("keeps a known period", () => {
    for (const p of PERIODS) expect(parsePeriod(p)).toBe(p);
  });

  it("falls back for a missing or unknown value", () => {
    expect(parsePeriod(null)).toBe("this-month");
    expect(parsePeriod(undefined)).toBe("this-month");
    expect(parsePeriod("")).toBe("this-month");
    expect(parsePeriod("next-year")).toBe("this-month");
    expect(parsePeriod("bogus", "last-month")).toBe("last-month");
  });
});

describe("PERIOD_LABEL", () => {
  it("names every period in sentence case", () => {
    expect(PERIODS.map((p) => PERIOD_LABEL[p])).toEqual(["This month", "Last month", "This quarter", "Custom range"]);
  });
});

describe("periodRange", () => {
  it("gives this month's first and last day, a leap February included", () => {
    expect(periodRange("this-month", "2026-11-27")).toEqual({ from: "2026-11-01", to: "2026-11-30" });
    expect(periodRange("this-month", "2028-02-10")).toEqual({ from: "2028-02-01", to: "2028-02-29" });
  });

  it("gives last month, across a year end", () => {
    expect(periodRange("last-month", "2026-11-27")).toEqual({ from: "2026-10-01", to: "2026-10-31" });
    expect(periodRange("last-month", "2027-01-01")).toEqual({ from: "2026-12-01", to: "2026-12-31" });
  });

  it("gives the calendar quarter of today, at its first and last month", () => {
    expect(periodRange("this-quarter", "2026-11-27")).toEqual({ from: "2026-10-01", to: "2026-12-31" });
    expect(periodRange("this-quarter", "2026-01-01")).toEqual({ from: "2026-01-01", to: "2026-03-31" });
    expect(periodRange("this-quarter", "2026-03-31")).toEqual({ from: "2026-01-01", to: "2026-03-31" });
    expect(periodRange("this-quarter", "2026-06-15")).toEqual({ from: "2026-04-01", to: "2026-06-30" });
  });

  it("takes a custom range as typed", () => {
    expect(periodRange("custom", "2026-11-27", { from: "2026-11-01", to: "2026-11-15" })).toEqual({ from: "2026-11-01", to: "2026-11-15" });
  });

  it("swaps custom ends given the wrong way round", () => {
    expect(periodRange("custom", "2026-11-27", { from: "2026-11-15", to: "2026-11-01" })).toEqual({ from: "2026-11-01", to: "2026-11-15" });
  });

  it("leaves a missing or invalid custom end open", () => {
    expect(periodRange("custom", "2026-11-27")).toEqual({ from: null, to: null });
    expect(periodRange("custom", "2026-11-27", { from: "2026-02-31", to: "" })).toEqual({ from: null, to: null });
    expect(periodRange("custom", "2026-11-27", { from: "2026-11-01" })).toEqual({ from: "2026-11-01", to: null });
  });
});
