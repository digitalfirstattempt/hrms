import { describe, expect, it } from "vitest";
import { builderFileName, exportFileName, formatCell, isNumeric } from "./format";

describe("formatCell", () => {
  it("shows a dash for nothing", () => {
    expect(formatCell("COUNT", null)).toBe("—");
    expect(formatCell("PERCENT", null)).toBe("—");
  });

  it("shows counts and days as they are", () => {
    expect(formatCell("COUNT", 12)).toBe("12");
    expect(formatCell("DAYS", 0)).toBe("0");
  });

  it("shows a percentage with at most one decimal and a sign", () => {
    expect(formatCell("PERCENT", 33.3)).toBe("33.3%");
    expect(formatCell("PERCENT", 100)).toBe("100%");
    expect(formatCell("PERCENT", 0)).toBe("0%");
  });

  it("shows money, which the API sends as paise, as rupees with two decimals", () => {
    expect(formatCell("MONEY", 0)).toBe("₹0.00");
    expect(formatCell("MONEY", 5)).toBe("₹0.05");
    expect(formatCell("MONEY", 123456789)).toBe("₹12,34,567.89");
    expect(formatCell("MONEY", null)).toBe("—");
  });

  it("shows text and codes as they are", () => {
    expect(formatCell("TEXT", "Deepa")).toBe("Deepa");
    expect(formatCell("CODE", "REQ-0001")).toBe("REQ-0001");
  });
});

describe("formatCell basis points", () => {
  it("shows hundredths of a percent with at most two decimals, negatives included", () => {
    expect(formatCell("BASIS_POINTS", 6429)).toBe("64.29%");
    expect(formatCell("BASIS_POINTS", -5)).toBe("-0.05%");
    expect(formatCell("BASIS_POINTS", null)).toBe("—");
    // A business day in words (T-2508).
    expect(formatCell("DATE", "2026-10-09")).toBe("9 Oct 2026");
    expect(formatCell("DATE", null)).toBe("—");
  });
});

describe("isNumeric", () => {
  it("is true for counts, percentages, days, money and basis points only", () => {
    const formats = ["TEXT", "CODE", "COUNT", "PERCENT", "DAYS", "MONEY", "BASIS_POINTS", "DATE"] as const;
    expect(formats.filter(isNumeric)).toEqual(["COUNT", "PERCENT", "DAYS", "MONEY", "BASIS_POINTS"]);
  });
});

describe("exportFileName", () => {
  it("matches the name the API gives the file", () => {
    expect(exportFileName("Recruiter performance", "2026-10-01", "2026-10-13")).toBe("recruiter-performance-2026-10-01-to-2026-10-13.csv");
  });
});

describe("builderFileName", () => {
  it("names the file after the dataset, the window and the format", () => {
    expect(builderFileName("Invoices", "2026-10-01", "2026-10-15", "XLSX")).toBe("invoices-2026-10-01-to-2026-10-15.xlsx");
    expect(builderFileName("Joinings", "2026-10-01", "2026-10-15", "PDF")).toBe("joinings-2026-10-01-to-2026-10-15.pdf");
  });
});
