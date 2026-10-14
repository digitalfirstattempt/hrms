import { describe, expect, it } from "vitest";
import {
  canGrantRewards,
  canSetTargets,
  PERFORMANCE_MONTH_PATTERN,
  REWARD_RECIPIENT_ROLES,
} from "./performance.js";
import { ROLES } from "./roles.js";

describe("performance roles", () => {
  it("lets the Owner, Managers and Team Leads set targets", () => {
    expect(ROLES.filter(canSetTargets)).toEqual(["BOSS", "MANAGER", "TL"]);
  });

  it("lets only the Owner and Managers give rewards", () => {
    expect(ROLES.filter(canGrantRewards)).toEqual(["BOSS", "MANAGER"]);
  });

  it("rewards Team Leads and Recruiters", () => {
    expect([...REWARD_RECIPIENT_ROLES]).toEqual(["TL", "RECRUITER"]);
  });
});

describe("PERFORMANCE_MONTH_PATTERN", () => {
  it("accepts YYYY-MM only", () => {
    expect(PERFORMANCE_MONTH_PATTERN.test("2026-10")).toBe(true);
    expect(PERFORMANCE_MONTH_PATTERN.test("2026-13")).toBe(false);
    expect(PERFORMANCE_MONTH_PATTERN.test("2026-10-01")).toBe(false);
    expect(PERFORMANCE_MONTH_PATTERN.test("26-10")).toBe(false);
  });
});
