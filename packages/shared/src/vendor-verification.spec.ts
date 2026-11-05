import { describe, expect, it } from "vitest";
import {
  isVendorApproved,
  missingStepFields,
  stepsUsingField,
  VENDOR_IDENTITY_FIELDS,
  VENDOR_STEP_FIELDS,
  VENDOR_VERIFICATION_STEPS,
  type VendorIdentityField,
} from "./vendor-verification.js";

describe("vendor verification", () => {
  it("every step of every type needs at least one known field", () => {
    for (const type of ["FREELANCER", "AGENCY"] as const) {
      for (const step of VENDOR_VERIFICATION_STEPS) {
        const fields = VENDOR_STEP_FIELDS[type][step];
        expect(fields.length).toBeGreaterThan(0);
        for (const field of fields) expect(VENDOR_IDENTITY_FIELDS).toContain(field);
      }
    }
  });

  it("an agency's tax step needs the company PAN, a freelancer's their own PAN", () => {
    expect(missingStepFields("AGENCY", "TAX", new Set())).toEqual(["COMPANY_PAN"]);
    expect(missingStepFields("FREELANCER", "TAX", new Set())).toEqual(["PAN"]);
  });

  it("lists only what is not on file", () => {
    const filled = new Set<VendorIdentityField>(["AADHAAR", "AUTHORIZED_PERSON_NAME"]);
    expect(missingStepFields("AGENCY", "IDENTITY", filled)).toEqual(["PAN"]);
    expect(missingStepFields("FREELANCER", "IDENTITY", filled)).toEqual([]);
  });

  it("a changed field resets the steps that list it", () => {
    expect(stepsUsingField("AGENCY", "IFSC")).toEqual(["BANK"]);
    expect(stepsUsingField("AGENCY", "PAN")).toEqual(["IDENTITY"]);
    expect(stepsUsingField("FREELANCER", "PAN")).toEqual(["TAX"]);
    expect(stepsUsingField("AGENCY", "COMPANY_PAN")).toEqual(["TAX"]);
  });

  it("only APPROVED passes the gate", () => {
    expect(isVendorApproved("APPROVED")).toBe(true);
    for (const status of ["PENDING_REVIEW", "IN_VERIFICATION", "REJECTED"] as const) {
      expect(isVendorApproved(status)).toBe(false);
    }
  });
});
