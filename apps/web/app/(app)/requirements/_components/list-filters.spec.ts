import { describe, expect, it } from "vitest";
import { REQUIREMENT_PANEL_KEYS, requirementPanelCount } from "./list-filters";

const NONE = { clientId: undefined, approval: undefined, priority: undefined, assigneeId: undefined, customField: undefined };

describe("requirementPanelCount", () => {
  it("is 0 with no panel filter set", () => {
    expect(requirementPanelCount(NONE)).toBe(0);
  });

  it("counts each set filter", () => {
    expect(requirementPanelCount({ ...NONE, clientId: "c1" })).toBe(1);
    expect(requirementPanelCount({ ...NONE, approval: "PENDING", priority: "HIGH" })).toBe(2);
    expect(requirementPanelCount({ clientId: "c1", approval: "PENDING", priority: "HIGH", assigneeId: "u1", customField: "f1" })).toBe(5);
    expect(requirementPanelCount({ ...NONE, customField: "f1" })).toBe(1);
  });
});

describe("REQUIREMENT_PANEL_KEYS", () => {
  it("clears client, approval, priority, assignee and the custom field, never search or status", () => {
    expect([...REQUIREMENT_PANEL_KEYS]).toEqual(["client", "approval", "priority", "assignee", "field", "fieldValue"]);
  });
});
