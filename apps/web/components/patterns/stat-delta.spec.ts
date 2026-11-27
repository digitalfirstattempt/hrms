import { describe, expect, it } from "vitest";
import { statDelta, statDeltaText } from "./stat-delta";

describe("statDelta", () => {
  it("is up with the percent rounded to one decimal", () => {
    expect(statDelta(126, 100.64)).toEqual({ direction: "up", percent: 25.2 });
    expect(statDelta(150, 100)).toEqual({ direction: "up", percent: 50 });
  });

  it("is down with a positive percent", () => {
    expect(statDelta(9, 12)).toEqual({ direction: "down", percent: 25 });
    expect(statDelta(0, 40)).toEqual({ direction: "down", percent: 100 });
  });

  it("is flat when nothing changed, 0 against 0 included", () => {
    expect(statDelta(14, 14)).toEqual({ direction: "flat", percent: 0 });
    expect(statDelta(0, 0)).toEqual({ direction: "flat", percent: null });
  });

  it("gives a direction but no percent when the previous number is 0", () => {
    expect(statDelta(5, 0)).toEqual({ direction: "up", percent: null });
    expect(statDelta(-5, 0)).toEqual({ direction: "down", percent: null });
  });

  it("reads a negative base the right way (a loss that shrank is up)", () => {
    expect(statDelta(-50, -100)).toEqual({ direction: "up", percent: 50 });
    expect(statDelta(-150, -100)).toEqual({ direction: "down", percent: 50 });
    expect(statDelta(50, -100)).toEqual({ direction: "up", percent: 150 });
  });

  it("is null when either number is missing or not finite", () => {
    expect(statDelta(null, 10)).toBeNull();
    expect(statDelta(10, null)).toBeNull();
    expect(statDelta(undefined, 10)).toBeNull();
    expect(statDelta(10, undefined)).toBeNull();
    expect(statDelta(Number.NaN, 10)).toBeNull();
    expect(statDelta(10, Number.POSITIVE_INFINITY)).toBeNull();
  });

  it("treats a change that rounds to 0% as flat, both ways", () => {
    expect(statDelta(100.01, 100)).toEqual({ direction: "flat", percent: 0 });
    expect(statDelta(99.96, 100)).toEqual({ direction: "flat", percent: 0 });
    expect(statDeltaText(statDelta(100.01, 100) ?? { direction: "up", percent: null })).toBe("no change vs last month");
  });

  it("keeps the smallest change that rounds to 0.1% as its direction", () => {
    expect(statDelta(100.1, 100)).toEqual({ direction: "up", percent: 0.1 });
    expect(statDelta(99.9, 100)).toEqual({ direction: "down", percent: 0.1 });
  });
});

describe("statDeltaText", () => {
  it("says up or down with the percent and the period", () => {
    expect(statDeltaText({ direction: "up", percent: 25.2 })).toBe("up 25.2% vs last month");
    expect(statDeltaText({ direction: "down", percent: 4 }, "vs last week")).toBe("down 4% vs last week");
  });

  it("leaves the percent out when there is none (previous 0)", () => {
    expect(statDeltaText({ direction: "up", percent: null })).toBe("up vs last month");
  });

  it("says no change for flat", () => {
    expect(statDeltaText({ direction: "flat", percent: 0 })).toBe("no change vs last month");
    expect(statDeltaText({ direction: "flat", percent: null })).toBe("no change vs last month");
  });

  it("drops the period for an empty label", () => {
    expect(statDeltaText({ direction: "down", percent: 10 }, "")).toBe("down 10%");
  });
});
