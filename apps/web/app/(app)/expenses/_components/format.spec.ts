import { describe, expect, it } from "vitest";
import { expenseCode, monthRange } from "./format";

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
