import { EMAIL_MESSAGE, GSTIN_CHECKSUM_MESSAGE, GSTIN_MESSAGE, PAN_MESSAGE, PHONE_MESSAGE } from "@fa/shared";
import { describe, expect, it } from "vitest";
import { contactChanges, contactFieldProblems, gstinField, taxNumberProblems } from "./contact-fields";

describe("contactFieldProblems (T-2441)", () => {
  it("passes empty and valid values on create", () => {
    expect(contactFieldProblems({ phone: "", email: "" })).toEqual({});
    expect(contactFieldProblems({ phone: "+91 98765 43210", email: "deepa@example.test" })).toEqual({});
    expect(contactFieldProblems({ phone: "09876543210", email: "" })).toEqual({});
  });

  it("refuses a landline, a short number, a leading 5 and a bad email with the shared sentences", () => {
    for (const phone of ["022 2345 6789", "98765", "5876543210", "98765432101"]) {
      expect(contactFieldProblems({ phone, email: "" })).toEqual({ phone: PHONE_MESSAGE });
    }
    expect(contactFieldProblems({ phone: "", email: "deepa@example" })).toEqual({ email: EMAIL_MESSAGE });
    expect(contactFieldProblems({ phone: "123", email: "x" })).toEqual({ phone: PHONE_MESSAGE, email: EMAIL_MESSAGE });
  });

  it("on edit leaves an unchanged saved value alone, even one saved before the rule", () => {
    const saved = { phone: "022 2345 6789", email: "old@legacy" };
    expect(contactFieldProblems({ phone: "022 2345 6789", email: "old@legacy" }, saved)).toEqual({});
    expect(contactFieldProblems({ phone: "022 2345 6780", email: "old@legacy" }, saved)).toEqual({ phone: PHONE_MESSAGE });
  });
});

describe("contactChanges (T-2441)", () => {
  it("sends both on create, empty as null", () => {
    expect(contactChanges({ phone: "9876543210", email: "" })).toEqual({ phone: "9876543210", email: null });
  });

  it("on edit sends only what changed; clearing sends null", () => {
    const saved = { phone: "9876543210", email: null };
    expect(contactChanges({ phone: "9876543210", email: "" }, saved)).toEqual({});
    expect(contactChanges({ phone: "", email: "deepa@example.test" }, saved)).toEqual({ phone: null, email: "deepa@example.test" });
  });
});

describe("gstinField (T-2441b)", () => {
  it("checks a new or changed GSTIN with the shared rule and gives it in capitals", () => {
    expect(gstinField(" 27aapfu0939f1zv ", null)).toEqual({ gstin: "27AAPFU0939F1ZV", problem: null });
    expect(gstinField("27AAPFU0939F1ZA", "27AAPFU0939F1ZV")).toEqual({ gstin: "27AAPFU0939F1ZA", problem: GSTIN_CHECKSUM_MESSAGE });
    expect(gstinField("", null)).toEqual({ gstin: "", problem: GSTIN_MESSAGE });
    expect(gstinField("", "27AAPFU0939F1ZV").problem).toBe(GSTIN_MESSAGE);
  });

  it("gives an unchanged one back exactly as stored, unchecked", () => {
    expect(gstinField(" 27AAPFU0939F1ZA", "27aapfu0939f1za")).toEqual({ gstin: "27aapfu0939f1za", problem: null });
  });
});

describe("taxNumberProblems (T-2441b)", () => {
  it("passes empty, missing and null numbers", () => {
    expect(taxNumberProblems({})).toEqual({});
    expect(taxNumberProblems({ pan: "", companyPan: null, gstin: null })).toEqual({});
  });

  it("ignores the spaces and dashes the API drops", () => {
    expect(taxNumberProblems({ pan: "abcde 1234-f", companyPan: "AAPFU0939F", gstin: "27 AAPFU0939F-1ZV" })).toEqual({});
  });

  it("names each wrong number, a lone dash too", () => {
    expect(taxNumberProblems({ pan: "ABCDE12345", companyPan: "-", gstin: "27AAPFU0939F1ZA" })).toEqual({ pan: PAN_MESSAGE, companyPan: PAN_MESSAGE, gstin: GSTIN_CHECKSUM_MESSAGE });
  });
});
