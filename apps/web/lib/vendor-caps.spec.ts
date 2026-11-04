import { describe, expect, it } from "vitest";
import { capReached, formatCapUse } from "./vendor-caps";

describe("vendor caps", () => {
  it("formats use against a cap", () => {
    expect(formatCapUse(2, 5)).toBe("2 of 5");
    expect(formatCapUse(2, null)).toBe("2, no limit");
  });
  it("reaches a cap only when there is one", () => {
    expect(capReached(5, 5)).toBe(true);
    expect(capReached(4, 5)).toBe(false);
    expect(capReached(99, null)).toBe(false);
  });
});
