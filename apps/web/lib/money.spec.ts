import { describe, expect, it } from "vitest";
import { formatPaise, paiseToRupeeInput, rupeeInputToPaise } from "./money";

describe("formatPaise", () => {
  it("shows paise only when there are any", () => {
    expect(formatPaise(3500050)).toBe("₹35,000.50");
    expect(formatPaise(3500000)).toBe("₹35,000");
  });

  it("uses Indian grouping", () => {
    expect(formatPaise(1234567800)).toBe("₹1,23,45,678");
  });

  it("formats small amounts", () => {
    expect(formatPaise(0)).toBe("₹0");
    expect(formatPaise(5)).toBe("₹0.05");
    expect(formatPaise(50)).toBe("₹0.50");
  });
});

describe("paiseToRupeeInput", () => {
  it("writes rupees as a user would type them", () => {
    expect(paiseToRupeeInput(3500050)).toBe("35000.50");
    expect(paiseToRupeeInput(3500000)).toBe("35000");
    expect(paiseToRupeeInput(5)).toBe("0.05");
    expect(paiseToRupeeInput(0)).toBe("0");
  });

  it("puts one leading minus on negative paise", () => {
    expect(paiseToRupeeInput(-150)).toBe("-1.50");
    expect(paiseToRupeeInput(-50)).toBe("-0.50");
    expect(paiseToRupeeInput(-5)).toBe("-0.05");
    expect(paiseToRupeeInput(-100)).toBe("-1");
    expect(paiseToRupeeInput(-3500050)).toBe("-35000.50");
  });

  it("writes -0 as 0", () => {
    expect(paiseToRupeeInput(-0)).toBe("0");
  });

  it("round-trips through rupeeInputToPaise", () => {
    for (const paise of [0, 1, 99, 100, 101, 3500050, 1234567899]) {
      expect(rupeeInputToPaise(paiseToRupeeInput(paise))).toBe(paise);
    }
  });
});

describe("rupeeInputToPaise", () => {
  it("turns typed rupees into paise without floating point", () => {
    expect(rupeeInputToPaise("35000")).toBe(3500000);
    expect(rupeeInputToPaise("35000.5")).toBe(3500050);
    expect(rupeeInputToPaise("35000.05")).toBe(3500005);
    expect(rupeeInputToPaise("0.29")).toBe(29);
    expect(rupeeInputToPaise("1.10")).toBe(110);
    expect(rupeeInputToPaise("0")).toBe(0);
  });

  it("ignores commas, spaces and the rupee sign", () => {
    expect(rupeeInputToPaise("35,000.5")).toBe(3500050);
    expect(rupeeInputToPaise("₹ 1,00,000")).toBe(10000000);
    expect(rupeeInputToPaise("  250  ")).toBe(25000);
  });

  it("treats empty text as no amount", () => {
    expect(rupeeInputToPaise("")).toBeNull();
    expect(rupeeInputToPaise("   ")).toBeNull();
    expect(rupeeInputToPaise("₹")).toBeNull();
  });

  it("rejects anything that is not a zero-or-more amount with at most two decimals", () => {
    for (const text of ["abc", "-5", "1.234", ".5", "5.", "1e3", "12a", "1.2.3", "+5"]) {
      expect(rupeeInputToPaise(text)).toBeUndefined();
    }
  });
});
