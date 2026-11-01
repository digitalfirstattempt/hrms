import { describe, expect, it } from "vitest";
import { isIdle } from "./idle";

describe("isIdle", () => {
  const minute = 60_000;

  it("is idle once the threshold has passed, not before", () => {
    expect(isIdle(0, 9 * minute + 59_999, 10)).toBe(false);
    expect(isIdle(0, 10 * minute, 10)).toBe(true);
    expect(isIdle(0, 3 * 60 * minute, 10)).toBe(true);
  });

  it("follows the configured threshold", () => {
    expect(isIdle(0, 2 * minute, 1)).toBe(true);
    expect(isIdle(0, 2 * minute, 120)).toBe(false);
  });
});
