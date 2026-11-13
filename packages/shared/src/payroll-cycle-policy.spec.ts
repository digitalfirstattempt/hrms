import { describe, expect, it } from "vitest";
import { cycleDates, cyclePolicyInForce } from "./payroll-cycle-policy.js";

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
});
