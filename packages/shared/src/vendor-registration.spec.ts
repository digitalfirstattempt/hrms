import { describe, expect, it } from "vitest";
import { PIN_PATTERN, VENDOR_REGISTRATION_DOCUMENT_FIELDS, VENDOR_REGISTRATION_ROLES, canManageVendorRegistration, canonicalStateName, registrationDocumentsFor } from "./vendor-registration.js";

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

  it("asks each vendor type for its own KYC set, one field per document (T-2065)", () => {
    expect(registrationDocumentsFor("FREELANCER").map((d) => d.field)).toEqual(["aadhaar", "pan", "bankProof"]);
    expect(registrationDocumentsFor("AGENCY").map((d) => d.field)).toEqual(["companyPan", "authorisedAadhaar", "authorisedPan", "bankProof"]);
    expect(new Set(VENDOR_REGISTRATION_DOCUMENT_FIELDS).size).toBe(VENDOR_REGISTRATION_DOCUMENT_FIELDS.length);
    // A fixed kind is open at most once per vendor, so no type asks for one twice.
    for (const type of ["FREELANCER", "AGENCY"] as const) {
      const kinds = registrationDocumentsFor(type).map((d) => d.kind);
      expect(new Set(kinds).size).toBe(kinds.length);
    }
  });
});
