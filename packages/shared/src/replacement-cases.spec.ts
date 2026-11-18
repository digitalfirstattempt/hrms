import { describe, expect, it } from "vitest";
import { canReadReplacementCases, canWriteReplacementCases, replacementAlertLevel } from "./replacement-cases.js";
import { ROLES } from "./roles.js";

describe("replacement cases", () => {
  it("lets the Owner, Managers and Team Leads write cases; Recruiters only read", () => {
    expect(ROLES.filter(canWriteReplacementCases)).toEqual(["BOSS", "MANAGER", "TL"]);
    expect(ROLES.filter(canReadReplacementCases)).toEqual(["BOSS", "MANAGER", "TL", "RECRUITER"]);
  });

  it("raises reminders at 3, 1 and 0 days", () => {
    expect(replacementAlertLevel(5)).toBeNull();
    expect(replacementAlertLevel(3)).toBe(3);
    expect(replacementAlertLevel(1)).toBe(1);
    expect(replacementAlertLevel(-2)).toBe(0);
  });
});
