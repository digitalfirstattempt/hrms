import { describe, expect, it } from "vitest";
import { ASSISTANT_ROLES, MAX_SUGGESTIONS, TEAM_REPORT_PERIODS, TEAM_REPORT_PERIOD_LABEL, canUseAssistant } from "./assistant.js";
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
