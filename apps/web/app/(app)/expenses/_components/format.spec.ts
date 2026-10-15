import { describe, expect, it } from "vitest";
import { expenseCode } from "./format";

describe("expenseCode", () => {
  it("pads to four digits", () => {
    expect(expenseCode(1)).toBe("EXP-0001");
    expect(expenseCode(12345)).toBe("EXP-12345");
  });
});
