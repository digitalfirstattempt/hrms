import { describe, expect, it } from "vitest";
import { wholeOrNull } from "./number-input";

describe("wholeOrNull", () => {
  it("maps empty to null", () => {
    expect(wholeOrNull("")).toBeNull();
    expect(wholeOrNull(" ")).toBeNull();
  });

  it("reads a whole number", () => {
    expect(wholeOrNull("30")).toBe(30);
    expect(wholeOrNull(" 7 ")).toBe(7);
    expect(wholeOrNull("0")).toBe(0);
  });
});
