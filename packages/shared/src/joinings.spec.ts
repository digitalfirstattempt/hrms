import { describe, expect, it } from "vitest";
import { canScheduleJoining, JOINING_READ_ROLES, JOINING_WRITE_ROLES } from "./joinings.js";
import { ROLES } from "./roles.js";

describe("joining roles", () => {
  it("lets the Owner, Managers and TLs schedule a joining", () => {
    expect(ROLES.filter(canScheduleJoining)).toEqual(["BOSS", "MANAGER", "TL"]);
    expect([...JOINING_WRITE_ROLES]).toEqual(["BOSS", "MANAGER", "TL"]);
  });

  it("lets Accounts read joinings but not schedule them", () => {
    expect([...JOINING_READ_ROLES]).toEqual(["BOSS", "MANAGER", "TL", "ACCOUNTS"]);
    expect(canScheduleJoining("ACCOUNTS")).toBe(false);
  });
});
