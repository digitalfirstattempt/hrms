import { describe, expect, it } from "vitest";
import { ANNOUNCING_ROLES, canPostAnnouncements } from "./announcements.js";
import { ROLES } from "./roles.js";

describe("canPostAnnouncements", () => {
  it("is the Owner, Managers and Team Leads only", () => {
    expect(ROLES.filter(canPostAnnouncements)).toEqual(["BOSS", "MANAGER", "TL"]);
  });

  it("keeps the list in step with the predicate", () => {
    expect([...ANNOUNCING_ROLES]).toEqual(ROLES.filter(canPostAnnouncements));
  });
});
