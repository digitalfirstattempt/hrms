import { describe, expect, it } from "vitest";
import { PIN_PATTERN, VENDOR_REGISTRATION_DOCUMENT_FIELDS, VENDOR_REGISTRATION_IDENTITY_KEYS, VENDOR_REGISTRATION_ROLES, canManageVendorRegistration, canonicalStateName, registrationDocumentsFor, registrationIdentityFor } from "./vendor-registration.js";
import { VENDOR_STEP_FIELDS, VENDOR_VERIFICATION_STEPS } from "./vendor-verification.js";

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

  it("asks each vendor type for exactly the identity details its verification steps need (T-2340)", () => {
    expect(registrationIdentityFor("FREELANCER").map((i) => i.key)).toEqual(["aadhaar", "pan", "bankAccount", "ifsc", "accountHolderName", "bankName"]);
    expect(registrationIdentityFor("AGENCY").map((i) => i.key)).toEqual([
      "companyPan",
      "authorizedPersonName",
      "aadhaar",
      "pan",
      "bankAccount",
      "ifsc",
      "accountHolderName",
      "bankName",
    ]);
    for (const type of ["FREELANCER", "AGENCY"] as const) {
      const needed = VENDOR_VERIFICATION_STEPS.flatMap((step) => VENDOR_STEP_FIELDS[type][step]);
      expect(registrationIdentityFor(type).map((i) => i.field).sort()).toEqual([...needed].sort());
    }
    expect(VENDOR_REGISTRATION_IDENTITY_KEYS).toHaveLength(8);
  });
});
