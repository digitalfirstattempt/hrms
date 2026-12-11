import { describe, expect, it } from "vitest";
import { canAssignRequirements, canWriteRequirements, clientNameText, filledRuleText, loadText, statusChoices, statusNeedsRequest, suggestedAssignee } from "./format";

describe("requirements permissions", () => {
  it("checks canWriteRequirements for each role", () => {
    expect(canWriteRequirements("BOSS")).toBe(true);
    expect(canWriteRequirements("MANAGER")).toBe(true);
    expect(canWriteRequirements("TL")).toBe(false);
    expect(canWriteRequirements("RECRUITER")).toBe(false);
    expect(canWriteRequirements("ACCOUNTS")).toBe(false);
  });

  it("checks canAssignRequirements for each role", () => {
    expect(canAssignRequirements("BOSS")).toBe(true);
    expect(canAssignRequirements("MANAGER")).toBe(true);
    expect(canAssignRequirements("TL")).toBe(true);
    expect(canAssignRequirements("RECRUITER")).toBe(false);
    expect(canAssignRequirements("ACCOUNTS")).toBe(false);
  });
});

describe("filledRuleText (T-887)", () => {
  it("says what the rule does, whether it reopens, and when it set the status", () => {
    expect(filledRuleText({ filledRule: "OFF", autoReopen: true, autoStatus: false })).toBe("Leave it as it is");
    expect(filledRuleText({ filledRule: "CLOSE", autoReopen: true, autoStatus: false })).toBe("Close it, open it again if a joiner leaves");
    expect(filledRuleText({ filledRule: "HOLD", autoReopen: false, autoStatus: true })).toBe("Put it on hold (set by this rule now)");
  });
});

describe("statusNeedsRequest", () => {
  it("is a request when a Manager picks On hold or Closed", () => {
    expect(statusNeedsRequest("MANAGER", "OPEN", "ON_HOLD")).toBe(true);
    expect(statusNeedsRequest("MANAGER", "OPEN", "CLOSED")).toBe(true);
  });
  it("is a plain edit for the Owner, an unchanged status and other statuses", () => {
    expect(statusNeedsRequest("BOSS", "OPEN", "ON_HOLD")).toBe(false);
    expect(statusNeedsRequest("MANAGER", "ON_HOLD", "ON_HOLD")).toBe(false);
    expect(statusNeedsRequest("MANAGER", "ON_HOLD", "OPEN")).toBe(false);
  });
});

describe("statusChoices", () => {
  const all = ["OPEN", "ON_HOLD", "CLOSED"] as const;
  it("hides hold and close from a Manager on a new requirement only", () => {
    expect(statusChoices("MANAGER", all, true)).toEqual(["OPEN"]);
    expect(statusChoices("MANAGER", all, false)).toEqual(["OPEN", "ON_HOLD", "CLOSED"]);
    expect(statusChoices("BOSS", all, true)).toEqual(["OPEN", "ON_HOLD", "CLOSED"]);
  });
});

describe("suggestedAssignee (T-2070, T-2454)", () => {
  const row = (id: string, openJobs: number, capacity: number) => ({ id, openJobs, capacity });

  it("suggests the person with the most room by share of capacity, the first on a tie", () => {
    expect(suggestedAssignee([row("a", 4, 5), row("b", 1, 2), row("c", 2, 10), row("d", 2, 10)])?.id).toBe("c");
  });

  it("skips people at or past their capacity", () => {
    expect(suggestedAssignee([row("a", 5, 5), row("b", 7, 5), row("c", 4, 5)])?.id).toBe("c");
  });

  it("suggests no one when everyone is full, or the list is empty", () => {
    expect(suggestedAssignee([row("a", 5, 5)])).toBeUndefined();
    expect(suggestedAssignee([])).toBeUndefined();
  });

  it("words a load", () => {
    expect(loadText({ openJobs: 3, capacity: 5 })).toBe("3 of 5 open jobs");
  });
});

describe("clientNameText (spec R4, T-2374)", () => {
  it("reads Shown when the name is shown and Confidential when it is hidden", () => {
    expect(clientNameText(true)).toBe("Shown");
    expect(clientNameText(false)).toBe("Confidential");
  });
});
