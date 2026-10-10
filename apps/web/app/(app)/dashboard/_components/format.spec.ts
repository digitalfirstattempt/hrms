import { describe, expect, it } from "vitest";
import { tileValue } from "./format";

describe("tileValue", () => {
  it("groups counts the Indian way", () => {
    expect(tileValue({ value: 1234567, unit: "COUNT" })).toBe("12,34,567");
  });

  it("shows a part of a total", () => {
    expect(tileValue({ value: 7, unit: "COUNT", of: 12 })).toBe("7 / 12");
  });

  it("shows paise as rupees", () => {
    expect(tileValue({ value: 1234500, unit: "PAISE" })).toBe("₹12,345");
    expect(tileValue({ value: 0, unit: "PAISE" })).toBe("₹0");
  });
});
