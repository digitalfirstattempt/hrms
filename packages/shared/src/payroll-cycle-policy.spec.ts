import { describe, expect, it } from "vitest";
import { cycleDates, cyclePolicyForCycle, cyclePolicyInForce } from "./payroll-cycle-policy.js";

describe("payroll cycle policy", () => {
  const v = [
    { effectiveFrom: "2026-01-01", cycleStartDay: 1 },
    { effectiveFrom: "2026-12-01", cycleStartDay: 26 },
  ];
  it("picks the latest version on or before the day", () => {
    expect(cyclePolicyInForce(v, "2025-12-31")).toBeNull();
    expect(cyclePolicyInForce(v, "2026-11-30")?.cycleStartDay).toBe(1);
    expect(cyclePolicyInForce(v, "2026-12-01")?.cycleStartDay).toBe(26);
  });
  it("dates a cycle", () => {
    expect(cycleDates("2026-02", 1)).toEqual({ first: "2026-02-01", last: "2026-02-28" });
    expect(cycleDates("2026-01", 26)).toEqual({ first: "2025-12-26", last: "2026-01-25" });
  });
  it("looks a cycle up by its own start date (T-1722)", () => {
    const w = [
      { effectiveFrom: "2026-01-01", cycleStartDay: 1 },
      { effectiveFrom: "2026-10-10", cycleStartDay: 26 },
    ];
    // 2026-11 starts 26 Oct, after the 10th: the 26 version. The 1st of the month would also say so.
    expect(cyclePolicyForCycle(w, "2026-11")?.cycleStartDay).toBe(26);
    // 2026-10 would start 26 Sep, before the 10 Oct change: the old version, a calendar October.
    expect(cyclePolicyForCycle(w, "2026-10")?.cycleStartDay).toBe(1);
    // A version from the 20th: cycle 2026-11 starts 26 Oct (after it) but the 1st-of-month lookup agrees; cycle 2026-10 differs.
    const x = [{ effectiveFrom: "2026-10-20", cycleStartDay: 26 }];
    expect(cyclePolicyForCycle(x, "2026-11")?.effectiveFrom).toBe("2026-10-20");
    expect(cyclePolicyForCycle(x, "2026-10")).toBeNull();
    // A version from 28 Oct does not apply to a cycle starting 26 Oct.
    expect(cyclePolicyForCycle([{ effectiveFrom: "2026-10-28", cycleStartDay: 26 }], "2026-11")).toBeNull();
    expect(cyclePolicyForCycle([], "2026-11")).toBeNull();
  });
});
