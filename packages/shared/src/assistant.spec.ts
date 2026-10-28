import { describe, expect, it } from "vitest";
import { ASSISTANT_ROLES, canUseAssistant } from "./assistant.js";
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
