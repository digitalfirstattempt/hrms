import { describe, expect, it } from "vitest";
import { GST_STATES, GSTIN_PATTERN, gstinCheckChar, gstStateName, isGstinChecksumValid, panOfGstin, placeOfSupplyOf } from "./gst-states.js";

describe("GSTIN_PATTERN (T-2386c)", () => {
  it("accepts a 15-character GSTIN in upper case", () => {
    expect(GSTIN_PATTERN.test("27AAPFU0939F1ZV")).toBe(true);
  });

  it("refuses short, lower-case and malformed ones", () => {
    for (const gstin of ["XYZ", "27AAPFU0939F1Z", "27aapfu0939f1zv", "27AAPFU0939F0ZV", "27AAPFU0939F1AV", ""]) {
      expect(GSTIN_PATTERN.test(gstin)).toBe(false);
    }
  });
});

describe("GST_STATES", () => {
  it("has unique two-digit codes in ascending order", () => {
    const codes = GST_STATES.map((state) => state.code);
    expect(new Set(codes).size).toBe(codes.length);
    expect(codes.every((code) => /^\d{2}$/.test(code))).toBe(true);
    expect([...codes].sort()).toEqual(codes);
  });

  it("has unique names", () => {
    const names = GST_STATES.map((state) => state.name);
    expect(new Set(names).size).toBe(names.length);
  });

  it("pins the codes the agency is likely to meet", () => {
    expect(gstStateName("27")).toBe("Maharashtra");
    expect(gstStateName("29")).toBe("Karnataka");
    expect(gstStateName("07")).toBe("Delhi");
    expect(gstStateName("33")).toBe("Tamil Nadu");
    expect(gstStateName("36")).toBe("Telangana");
    expect(gstStateName("37")).toBe("Andhra Pradesh");
    expect(gstStateName("24")).toBe("Gujarat");
    expect(gstStateName("19")).toBe("West Bengal");
  });

  it("leaves out the retired codes", () => {
    expect(gstStateName("25")).toBeNull();
    expect(gstStateName("28")).toBeNull();
  });
});

describe("gstStateName", () => {
  it("is null for an unknown or malformed code", () => {
    expect(gstStateName("00")).toBeNull();
    expect(gstStateName("55")).toBeNull();
    expect(gstStateName("")).toBeNull();
    expect(gstStateName("2")).toBeNull();
  });
});

describe("placeOfSupplyOf", () => {
  it("is the state name and code from the first two digits", () => {
    expect(placeOfSupplyOf("29AAPFU0939F1ZV")).toBe("Karnataka (29)");
    expect(placeOfSupplyOf("27AAPFU0939F1ZV")).toBe("Maharashtra (27)");
    expect(placeOfSupplyOf("07AAPFU0939F1ZV")).toBe("Delhi (07)");
  });

  it("gives the code alone when it is not on the list", () => {
    expect(placeOfSupplyOf("55AAPFU0939F1ZV")).toBe("State code 55");
  });

  it("is null when the text does not start with two digits", () => {
    expect(placeOfSupplyOf("")).toBeNull();
    expect(placeOfSupplyOf("AAPFU0939F")).toBeNull();
    expect(placeOfSupplyOf("2")).toBeNull();
  });
});

describe("panOfGstin", () => {
  it("is characters 3 to 12", () => {
    expect(panOfGstin("27AAPFU0939F1ZV")).toBe("AAPFU0939F");
    expect(panOfGstin("29ABCDE1234F1Z5")).toBe("ABCDE1234F");
  });

  it("is null unless the GSTIN has 15 characters", () => {
    expect(panOfGstin("27AAPFU0939F1Z")).toBeNull();
    expect(panOfGstin("27AAPFU0939F1ZVX")).toBeNull();
    expect(panOfGstin("")).toBeNull();
  });
});

describe("GSTIN check character (T-857, D-203)", () => {
  it("accepts GSTINs whose last character is the check character", () => {
    for (const gstin of ["27AAPFU0939F1ZV", "29AABCT1332L1ZA", "07AAACI1195H1ZO"]) {
      expect(isGstinChecksumValid(gstin), gstin).toBe(true);
    }
  });

  it("refuses a mistyped character, a wrong length and lower case", () => {
    expect(isGstinChecksumValid("27AAPFU0939F1ZA")).toBe(false);
    expect(isGstinChecksumValid("27AAPFU0938F1ZV")).toBe(false);
    expect(isGstinChecksumValid("27AAPFU0939F1Z")).toBe(false);
    expect(isGstinChecksumValid("27aapfu0939f1zv")).toBe(false);
  });

  it("works the check character out from the first 14 only", () => {
    expect(gstinCheckChar("27AAPFU0939F1Z")).toBe("V");
    expect(gstinCheckChar("27AAPFU0939F1")).toBeNull();
    expect(gstinCheckChar("27aapfu0939f1z")).toBeNull();
  });
});
