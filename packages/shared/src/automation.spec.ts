import { describe, expect, it } from "vitest";
import { AUTOMATION_EVENT_FIELDS, AUTOMATION_EVENT_LABEL, AUTOMATION_EVENTS, canManageAutomation, conditionsHold, isAutomationEvent } from "./automation.js";
import { ROLES } from "./roles.js";

describe("automation", () => {
  it("labels and filters every event", () => {
    for (const event of AUTOMATION_EVENTS) {
      expect(AUTOMATION_EVENT_LABEL[event]).toBeTruthy();
      expect(AUTOMATION_EVENT_FIELDS[event]).toBeDefined();
    }
  });

  it("knows an event", () => {
    expect(isAutomationEvent("candidate.created")).toBe(true);
    expect(isAutomationEvent("nope")).toBe(false);
    expect(isAutomationEvent(1)).toBe(false);
  });

  it("lets only the Owner manage rules", () => {
    expect(ROLES.filter(canManageAutomation)).toEqual(["BOSS"]);
  });

  it("checks conditions against the facts", () => {
    expect(conditionsHold([], {})).toBe(true);
    expect(conditionsHold([{ field: "stage", op: "IN", values: ["SELECTED"] }], { stage: "SELECTED" })).toBe(true);
    expect(conditionsHold([{ field: "stage", op: "IN", values: ["SELECTED"] }], { stage: "DROPPED" })).toBe(false);
    expect(conditionsHold([{ field: "stage", op: "NOT_IN", values: ["DROPPED"] }], { stage: "SELECTED" })).toBe(true);
    expect(conditionsHold([{ field: "stage", op: "NOT_IN", values: ["DROPPED"] }], { stage: "DROPPED" })).toBe(false);
    expect(conditionsHold([{ field: "stage", op: "NOT_IN", values: ["DROPPED"] }], {})).toBe(false);
  });
});
