import { describe, expect, it } from "vitest";
import {
  EMAIL_MESSAGE,
  GSTIN_CHECKSUM_MESSAGE,
  GSTIN_MESSAGE,
  GSTIN_STATE_MESSAGE,
  gstinProblem,
  isEmail,
  isGstin,
  isIndianPhone,
  isPan,
  isPin,
  PAN_MESSAGE,
  PAN_PATTERN,
} from "./contact-validation.js";
import { gstinCheckChar } from "./gst-states.js";

/** A GSTIN with a right check character for any first 14 characters. */
function withCheck(first14: string): string {
  return first14 + (gstinCheckChar(first14) ?? "?");
}

describe("isIndianPhone (T-2441)", () => {
  it("accepts 10 digits starting 6 to 9, with or without +91, 91 or 0 and separators", () => {
    for (const phone of ["9876543210", "6000000000", "+91 98765 43210", "919876543210", "09876543210", "98765-43210", "(98765) 43210"]) {
      expect(isIndianPhone(phone)).toBe(true);
    }
  });

  it("refuses 9 or 11 digits, a leading 5, landlines, letters and empty text", () => {
    for (const phone of ["987654321", "98765432101", "5876543210", "022 2345 6789", "98765abcde", "", "   ", "+1 9876543210"]) {
      expect(isIndianPhone(phone)).toBe(false);
    }
  });
});

describe("isEmail (T-2441)", () => {
  it("accepts an address with a dotted domain, trimmed", () => {
    for (const email of ["deepa@example.test", "deepa.k+jobs@mail.example.co.in", "  deepa@example.test  "]) {
      expect(isEmail(email)).toBe(true);
    }
  });

  it("refuses no @, no dot in the domain, empty labels, spaces and empty text", () => {
    for (const email of ["deepa", "deepa@example", "deepa@.test", "deepa@example.", "de epa@example.test", "@example.test", "deepa@@example.test", ""]) {
      expect(isEmail(email)).toBe(false);
    }
  });

  it("has a message that never repeats the value", () => {
    expect(EMAIL_MESSAGE).toBe("Enter a valid email address.");
  });
});

describe("isPin (T-2441)", () => {
  it("accepts six digits not starting with 0, boundaries included", () => {
    for (const pin of ["100000", "411001", "999999", " 560001 "]) expect(isPin(pin)).toBe(true);
  });

  it("refuses a leading 0, 5 or 7 digits, letters and empty text", () => {
    for (const pin of ["012345", "000000", "41100", "4110011", "41100A", ""]) expect(isPin(pin)).toBe(false);
  });
});

describe("isPan (T-2441)", () => {
  it("accepts 5 letters, 4 digits and 1 letter, lower case after upper-casing", () => {
    for (const pan of ["AAPFU0939F", "aapfu0939f", " ABCDE1234F "]) expect(isPan(pan)).toBe(true);
  });

  it("refuses 9 or 11 characters, the wrong mix and empty text", () => {
    for (const pan of ["AAPFU0939", "AAPFU0939FF", "AAAA99999A", "AAPFU09391", "1APFU0939F", ""]) expect(isPan(pan)).toBe(false);
  });

  it("keeps the pattern upper case only (callers upper-case first) and the message", () => {
    expect(PAN_PATTERN.test("aapfu0939f")).toBe(false);
    expect(PAN_MESSAGE).toBe("Enter the PAN as 5 letters, 4 digits and 1 letter.");
  });
});

describe("gstinProblem / isGstin (T-2441)", () => {
  it("accepts a valid GSTIN, in lower case and with spaces around it", () => {
    for (const gstin of ["27AAPFU0939F1ZV", "27aapfu0939f1zv", "  27AAPFU0939F1ZV "]) {
      expect(gstinProblem(gstin)).toBeNull();
      expect(isGstin(gstin)).toBe(true);
    }
  });

  it("names the shape for 14 or 16 characters, a malformed one or empty text", () => {
    for (const gstin of ["27AAPFU0939F1Z", "27AAPFU0939F1ZVV", "27AAPFU0939F1AV", "XYZ", ""]) {
      expect(gstinProblem(gstin)).toBe(GSTIN_MESSAGE);
      expect(isGstin(gstin)).toBe(false);
    }
  });

  it("names the state code when it is not on the list, even with a right check character", () => {
    for (const code of ["00", "25", "28", "55"]) {
      const gstin = withCheck(`${code}AAPFU0939F1Z`);
      expect(gstinProblem(gstin)).toBe(GSTIN_STATE_MESSAGE);
    }
  });

  it("names the check character when one character is mistyped", () => {
    expect(gstinProblem("27AAPFU0939F1ZA")).toBe(GSTIN_CHECKSUM_MESSAGE);
    expect(gstinProblem("27AAPFU0938F1ZV")).toBe(GSTIN_CHECKSUM_MESSAGE);
  });

  it("accepts the first and last listed state codes with a right check character", () => {
    expect(isGstin(withCheck("01AAPFU0939F1Z"))).toBe(true);
    expect(isGstin(withCheck("99AAPFU0939F1Z"))).toBe(true);
  });
});
