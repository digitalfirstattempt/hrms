import { describe, expect, it } from "vitest";
import { parseAmount } from "./disbursement";

describe("parseAmount", () => {
  it("turns rupees into integer paise", () => {
    expect(parseAmount("35,000.5", 5_000_000)).toEqual({ paise: 3_500_050 });
    expect(parseAmount("1", 100)).toEqual({ paise: 100 });
  });
  it("refuses empty, malformed, zero and too much", () => {
    expect(parseAmount("", 100)).toEqual({ error: "Enter the amount." });
    expect(parseAmount("1.234", 100)).toEqual({ error: "Enter the amount in rupees, with at most two decimals." });
    expect(parseAmount("0", 100)).toEqual({ error: "The amount must be more than zero." });
    expect(parseAmount("1.01", 100)).toEqual({ error: "The amount is more than this payslip can take." });
  });
});
