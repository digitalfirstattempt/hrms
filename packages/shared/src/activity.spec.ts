import { describe, expect, it } from "vitest";
import { ACTIVITY, ACTIVITY_FEED_ROLES, ACTIVITY_KINDS } from "./activity.js";

describe("activity feed", () => {
  it("has a label and a verb for every kind", () => {
    for (const kind of ACTIVITY_KINDS) {
      expect(ACTIVITY[kind].label).not.toBe("");
      expect(ACTIVITY[kind].verb).not.toBe("");
    }
  });

  it("is for the Owner and Managers", () => {
    expect([...ACTIVITY_FEED_ROLES]).toEqual(["BOSS", "MANAGER"]);
  });
});
