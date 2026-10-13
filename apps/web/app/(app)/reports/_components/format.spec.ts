import { describe, expect, it } from "vitest";
import { exportFileName, formatCell, isNumeric } from "./format";

describe("formatCell", () => {
  it("shows a dash for nothing", () => {
    expect(formatCell("COUNT", null)).toBe("—");
    expect(formatCell("PERCENT", null)).toBe("—");
  });

  it("shows counts and days as they are", () => {
    expect(formatCell("COUNT", 12)).toBe("12");
    expect(formatCell("DAYS", 0)).toBe("0");
  });

  it("shows a percentage with one decimal and a sign", () => {
    expect(formatCell("PERCENT", 33.3)).toBe("33.3%");
    expect(formatCell("PERCENT", 100)).toBe("100.0%");
    expect(formatCell("PERCENT", 0)).toBe("0.0%");
  });

  it("shows text and codes as they are", () => {
    expect(formatCell("TEXT", "Deepa")).toBe("Deepa");
    expect(formatCell("CODE", "REQ-0001")).toBe("REQ-0001");
  });
});

describe("isNumeric", () => {
  it("is true for counts, percentages and days only", () => {
    const formats = ["TEXT", "CODE", "COUNT", "PERCENT", "DAYS"] as const;
    expect(formats.filter(isNumeric)).toEqual(["COUNT", "PERCENT", "DAYS"]);
  });
});

describe("exportFileName", () => {
  it("matches the name the API gives the file", () => {
    expect(exportFileName("Recruiter performance", "2026-10-01", "2026-10-13")).toBe("recruiter-performance-2026-10-01-to-2026-10-13.csv");
  });
});
