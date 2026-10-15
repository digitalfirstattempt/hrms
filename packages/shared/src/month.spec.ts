import { describe, expect, it } from "vitest";
import { isMonth, MONTH_PATTERN } from "./month.js";

describe("MONTH_PATTERN and isMonth", () => {
  it("accepts YYYY-MM with a month from 01 to 12", () => {
    expect(isMonth("2026-10")).toBe(true);
    expect(isMonth("2026-01")).toBe(true);
    expect(isMonth("2026-12")).toBe(true);
    expect(MONTH_PATTERN.test("2026-10")).toBe(true);
  });

  it("refuses anything else", () => {
    expect(isMonth("2026-13")).toBe(false);
    expect(isMonth("2026-00")).toBe(false);
    expect(isMonth("2026-1")).toBe(false);
    expect(isMonth("26-10")).toBe(false);
    expect(isMonth("2026-10-01")).toBe(false);
    expect(isMonth(" 2026-10")).toBe(false);
    expect(isMonth("2026-10\n")).toBe(false);
    expect(isMonth("")).toBe(false);
  });
});
