import { describe, expect, it } from "vitest";
import { canWriteVendors, VENDOR_STATUS_LABEL, VENDOR_STATUSES, VENDOR_WRITE_ROLES } from "./vendors.js";

describe("vendors shared logic", () => {
  it("defines expected vendor statuses and labels", () => {
    expect(VENDOR_STATUSES).toEqual(["ACTIVE", "ON_HOLD", "INACTIVE"]);
    expect(VENDOR_STATUS_LABEL.ACTIVE).toBe("Active");
  });

  it("checks canWriteVendors correctly for each role", () => {
    expect(canWriteVendors("BOSS")).toBe(true);
    expect(canWriteVendors("MANAGER")).toBe(true);
    expect(canWriteVendors("TL")).toBe(false);
    expect(canWriteVendors("RECRUITER")).toBe(false);
    expect(canWriteVendors("ACCOUNTS")).toBe(false);
  });
});
