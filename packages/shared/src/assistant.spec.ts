import { describe, expect, it } from "vitest";
import { AI_NOT_SET_UP_REASON, AI_OFF_REASON, ASSISTANT_ROLES, MAX_SUGGESTIONS, TEAM_REPORT_PERIODS, TEAM_REPORT_PERIOD_LABEL, aiOffReason, canUseAssistant } from "./assistant.js";
import { findNavItem } from "./nav.js";
import { ROLES } from "./roles.js";

describe("assistant roles", () => {
  it("lets the Owner, Managers and Team Leads use it", () => {
    expect(ROLES.filter(canUseAssistant)).toEqual(["BOSS", "MANAGER", "TL"]);
  });

  it("is the same list as the AI assistant module's nav roles", () => {
    expect(findNavItem("ai")?.roles).toEqual([...ASSISTANT_ROLES]);
  });
});

describe("suggestions and team reports", () => {
  it("holds a few items a day and two report windows with a label each", () => {
    expect(MAX_SUGGESTIONS).toBe(5);
    expect([...TEAM_REPORT_PERIODS]).toEqual(["WEEK", "MONTH"]);
    expect(Object.keys(TEAM_REPORT_PERIOD_LABEL)).toEqual([...TEAM_REPORT_PERIODS]);
  });
});

describe("aiOffReason (T-2508)", () => {
  it("is null while the AI answers, else names the switch before the missing key", () => {
    expect(aiOffReason({ enabled: true, aiOff: false })).toBeNull();
    expect(aiOffReason({ enabled: false, aiOff: true })).toBe(AI_OFF_REASON);
    expect(aiOffReason({ enabled: false, aiOff: false })).toBe(AI_NOT_SET_UP_REASON);
  });
});
