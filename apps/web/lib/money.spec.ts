import { describe, expect, it } from "vitest";
import { basisPointsToPercentInput, formatPaise, formatPaiseFixed, paiseToRupeeInput, percentInputToBasisPoints, rupeeInputToPaise, strictRupeesToPaise } from "./money";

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

describe("formatPaiseFixed", () => {
  it("always shows two decimals with Indian grouping", () => {
    expect(formatPaiseFixed(45050)).toBe("₹450.50");
    expect(formatPaiseFixed(45000)).toBe("₹450.00");
    expect(formatPaiseFixed(0)).toBe("₹0.00");
    expect(formatPaiseFixed(12345600)).toBe("₹1,23,456.00");
  });
});

describe("strictRupeesToPaise", () => {
  it("reads typed rupees as integer paise", () => {
    expect(strictRupeesToPaise("450")).toBe(45000);
    expect(strictRupeesToPaise("450.5")).toBe(45050);
    expect(strictRupeesToPaise("450.05")).toBe(45005);
    expect(strictRupeesToPaise("0")).toBe(0);
    expect(strictRupeesToPaise("0.01")).toBe(1);
  });

  it("allows commas only between digits and trims the ends", () => {
    expect(strictRupeesToPaise("1,200.50")).toBe(120050);
    expect(strictRupeesToPaise("1,20,000")).toBe(12000000);
    expect(strictRupeesToPaise("  450  ")).toBe(45000);
    expect(strictRupeesToPaise(",450")).toBeNull();
    expect(strictRupeesToPaise("450,")).toBeNull();
    expect(strictRupeesToPaise("1,,200")).toBeNull();
    expect(strictRupeesToPaise("1,200,.5")).toBeNull();
  });

  it("is null for anything that is not an amount, including empty text", () => {
    expect(strictRupeesToPaise("")).toBeNull();
    expect(strictRupeesToPaise("   ")).toBeNull();
    expect(strictRupeesToPaise("abc")).toBeNull();
    expect(strictRupeesToPaise("₹450")).toBeNull();
    expect(strictRupeesToPaise("1 200")).toBeNull();
    expect(strictRupeesToPaise("-5")).toBeNull();
    expect(strictRupeesToPaise("450.")).toBeNull();
    expect(strictRupeesToPaise(".5")).toBeNull();
    expect(strictRupeesToPaise("450.123")).toBeNull();
  });
});

describe("percent and basis points", () => {
  it("round-trips typed percents", () => {
    expect(percentInputToBasisPoints("8.33")).toBe(833);
    expect(percentInputToBasisPoints("8.3%")).toBe(830);
    expect(percentInputToBasisPoints("100")).toBe(10000);
    expect(percentInputToBasisPoints("8.333")).toBeNull();
    expect(percentInputToBasisPoints("")).toBeNull();
    expect(basisPointsToPercentInput(833)).toBe("8.33");
    expect(basisPointsToPercentInput(830)).toBe("8.3");
    expect(basisPointsToPercentInput(1000)).toBe("10");
    expect(basisPointsToPercentInput(5)).toBe("0.05");
  });
});
