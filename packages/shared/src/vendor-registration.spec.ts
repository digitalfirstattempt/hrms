import { describe, expect, it } from "vitest";
import { PIN_PATTERN, VENDOR_REGISTRATION_ROLES, canManageVendorRegistration, canonicalStateName } from "./vendor-registration.js";

describe("vendor registration", () => {
  it("lets only the Owner and Managers issue links", () => {
    expect([...VENDOR_REGISTRATION_ROLES].sort()).toEqual(["BOSS", "MANAGER"]);
    expect(canManageVendorRegistration("TL")).toBe(false);
    expect(canManageVendorRegistration("ACCOUNTS")).toBe(false);
  });

  it("checks PIN codes", () => {
    expect(PIN_PATTERN.test("411001")).toBe(true);
    expect(PIN_PATTERN.test("011001")).toBe(false);
    expect(PIN_PATTERN.test("41100")).toBe(false);
  });

  it("finds a state in any case and refuses others", () => {
    expect(canonicalStateName(" maharashtra ")).toBe("Maharashtra");
    expect(canonicalStateName("Atlantis")).toBeNull();
  });
});
