import { describe, expect, it } from "vitest";
import { CLIENT_PANEL_KEYS, clientPanelCount } from "./list-filters";

const NONE = { approvalStatus: undefined, serviceType: undefined, managerId: undefined, customField: undefined };

describe("clientPanelCount", () => {
  it("is 0 with no panel filter set", () => {
    expect(clientPanelCount(NONE)).toBe(0);
  });

  it("counts each set filter", () => {
    expect(clientPanelCount({ ...NONE, approvalStatus: "PENDING" })).toBe(1);
    expect(clientPanelCount({ ...NONE, serviceType: "PERMANENT", managerId: "m1" })).toBe(2);
    expect(clientPanelCount({ approvalStatus: "PENDING", serviceType: "PERMANENT", managerId: "m1", customField: "f1" })).toBe(4);
  });
});

describe("CLIENT_PANEL_KEYS", () => {
  it("clears approval, service, manager and the custom field with its value, never search, status, fee revision or the open client", () => {
    expect([...CLIENT_PANEL_KEYS]).toEqual(["approval", "service", "manager", "field", "fieldValue"]);
  });
});
