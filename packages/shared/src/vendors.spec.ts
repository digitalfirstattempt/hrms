import { describe, expect, it } from "vitest";
import { ROLES, type Role } from "./roles.js";
import {
  canWriteVendors,
  VENDOR_STATUS_LABEL,
  VENDOR_STATUSES,
  VENDOR_WRITE_ROLES,
} from "./vendors.js";

describe("VENDOR_STATUSES", () => {
  it("pins the vendor status list and labels", () => {
    expect([...VENDOR_STATUSES]).toEqual(["ACTIVE", "ON_HOLD", "INACTIVE"]);
    expect(Object.keys(VENDOR_STATUS_LABEL).sort()).toEqual([...VENDOR_STATUSES].sort());
    expect(VENDOR_STATUS_LABEL.ACTIVE).toBe("Active");
    expect(VENDOR_STATUS_LABEL.ON_HOLD).toBe("On hold");
    expect(VENDOR_STATUS_LABEL.INACTIVE).toBe("Inactive");
  });
});

describe("canWriteVendors", () => {
  it.each<[Role, boolean]>([
    ["BOSS", true],
    ["MANAGER", true],
    ["TL", false],
    ["RECRUITER", false],
    ["ACCOUNTS", false],
  ])("%s -> %s", (role, allowed) => {
    expect(canWriteVendors(role)).toBe(allowed);
  });

  it("agrees with VENDOR_WRITE_ROLES for every role", () => {
    for (const role of ROLES) {
      expect(canWriteVendors(role)).toBe((VENDOR_WRITE_ROLES as readonly string[]).includes(role));
    }
  });
});
