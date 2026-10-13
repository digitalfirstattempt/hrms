import { describe, expect, it } from "vitest";
import { expenseCode, formatDay, formatMoment, formatPaise, monthRange, rupeesToPaise } from "./format";

describe("formatPaise", () => {
  it("always shows two decimals with Indian grouping", () => {
    expect(formatPaise(45050)).toBe("₹450.50");
    expect(formatPaise(45000)).toBe("₹450.00");
    expect(formatPaise(0)).toBe("₹0.00");
    expect(formatPaise(12345600)).toBe("₹1,23,456.00");
  });
});

describe("rupeesToPaise", () => {
  it("reads typed rupees as integer paise", () => {
    expect(rupeesToPaise("450")).toBe(45000);
    expect(rupeesToPaise("450.5")).toBe(45050);
    expect(rupeesToPaise("450.05")).toBe(45005);
    expect(rupeesToPaise("0")).toBe(0);
    expect(rupeesToPaise("0.01")).toBe(1);
  });

  it("allows commas only between digits and trims the ends", () => {
    expect(rupeesToPaise("1,200.50")).toBe(120050);
    expect(rupeesToPaise("1,20,000")).toBe(12000000);
    expect(rupeesToPaise("  450  ")).toBe(45000);
    expect(rupeesToPaise(",450")).toBeNull();
    expect(rupeesToPaise("450,")).toBeNull();
    expect(rupeesToPaise("1,,200")).toBeNull();
    expect(rupeesToPaise("1,200,.5")).toBeNull();
  });

  it("is null for anything that is not an amount, including empty text", () => {
    expect(rupeesToPaise("")).toBeNull();
    expect(rupeesToPaise("   ")).toBeNull();
    expect(rupeesToPaise("abc")).toBeNull();
    expect(rupeesToPaise("₹450")).toBeNull();
    expect(rupeesToPaise("1 200")).toBeNull();
    expect(rupeesToPaise("-5")).toBeNull();
    expect(rupeesToPaise("450.")).toBeNull();
    expect(rupeesToPaise(".5")).toBeNull();
    expect(rupeesToPaise("450.123")).toBeNull();
  });
});

describe("formatDay", () => {
  it("shows a business date with no time zone shift", () => {
    expect(formatDay("2026-10-09")).toBe("9 Oct 2026");
    expect(formatDay("2026-01-01")).toBe("1 Jan 2026");
  });
});

describe("formatMoment", () => {
  it("shows an instant in India time with the year", () => {
    expect(formatMoment("2026-10-09T07:00:00.000Z")).toBe("9 Oct 2026, 12:30 pm");
    // 19:00 UTC is already the next day in India.
    expect(formatMoment("2026-10-09T19:00:00.000Z")).toBe("10 Oct 2026, 12:30 am");
  });
});

describe("monthRange", () => {
  it("gives the first and last day of the month", () => {
    expect(monthRange("2026-10")).toEqual({ from: "2026-10-01", to: "2026-10-31" });
    expect(monthRange("2026-02")).toEqual({ from: "2026-02-01", to: "2026-02-28" });
    expect(monthRange("2028-02")).toEqual({ from: "2028-02-01", to: "2028-02-29" });
  });

  it("is null for text that is not a month", () => {
    expect(monthRange("")).toBeNull();
    expect(monthRange("2026-13")).toBeNull();
    expect(monthRange("2026-00")).toBeNull();
    expect(monthRange("2026-1")).toBeNull();
  });
});

describe("expenseCode", () => {
  it("pads to four digits", () => {
    expect(expenseCode(1)).toBe("EXP-0001");
    expect(expenseCode(12345)).toBe("EXP-12345");
  });
});
