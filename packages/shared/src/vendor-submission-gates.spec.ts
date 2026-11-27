import { describe, expect, it } from "vitest";
import { missingVendorGateFields, VENDOR_SUBMISSION_GATE_FIELDS, VENDOR_SUBMISSION_GATE_LABEL, type VendorSubmissionGateValues } from "./vendor-submission-gates.js";

const complete: VendorSubmissionGateValues = {
  resume: "resumes/deepa.pdf",
  experienceMonths: 30,
  currentLocation: "Pune",
  currentCtcPaise: 24_000_000,
  expectedCtcPaise: 30_000_000,
  noticePeriodDays: 15,
};

describe("vendor submission gates (T-881, T-2396)", () => {
  it("lists the six fields in the order a vendor is told about them, each with its words", () => {
    expect(VENDOR_SUBMISSION_GATE_FIELDS).toEqual(["resume", "experienceMonths", "currentLocation", "currentCtcPaise", "expectedCtcPaise", "noticePeriodDays"]);
    expect(VENDOR_SUBMISSION_GATE_FIELDS.map((field) => VENDOR_SUBMISSION_GATE_LABEL[field])).toEqual(["resume", "experience", "current location", "current CTC", "expected CTC", "notice period"]);
  });

  it("passes a complete candidate", () => {
    expect(missingVendorGateFields(complete)).toEqual([]);
  });

  it("counts zero as a value: a fresher, no current pay, can join at once", () => {
    expect(missingVendorGateFields({ ...complete, experienceMonths: 0, currentCtcPaise: 0, expectedCtcPaise: 0, noticePeriodDays: 0 })).toEqual([]);
  });

  it.each(VENDOR_SUBMISSION_GATE_FIELDS)("names %s when it is null", (field) => {
    expect(missingVendorGateFields({ ...complete, [field]: null })).toEqual([field]);
  });

  it("treats a location of only spaces as missing, and a resume object as present", () => {
    expect(missingVendorGateFields({ ...complete, currentLocation: "   " })).toEqual(["currentLocation"]);
    expect(missingVendorGateFields({ ...complete, resume: { fileName: "deepa.pdf" } })).toEqual([]);
  });

  it("names every gap in list order for an empty candidate", () => {
    expect(missingVendorGateFields({ resume: null, experienceMonths: null, currentLocation: null, currentCtcPaise: null, expectedCtcPaise: null, noticePeriodDays: null })).toEqual([...VENDOR_SUBMISSION_GATE_FIELDS]);
  });
});
