import { describe, expect, it } from "vitest";
import {
  VENDOR_DOCUMENT_SOURCE_LABEL,
  VENDOR_DOCUMENT_SOURCES,
  VENDOR_FILE_EXPIRING_DAYS,
  VENDOR_FILE_EXPIRY_LABEL,
  VENDOR_FILE_EXPIRY_STATES,
  vendorFileExpiry,
} from "./vendor-files.js";

describe("vendorFileExpiry", () => {
  const today = "2026-12-13";

  it("is null with no expiry day", () => {
    expect(vendorFileExpiry(null, today)).toBeNull();
    expect(vendorFileExpiry(undefined, today)).toBeNull();
    expect(vendorFileExpiry("", today)).toBeNull();
  });

  it("is EXPIRED once the expiry day is past", () => {
    expect(vendorFileExpiry("2026-12-12", today)).toBe("EXPIRED");
    expect(vendorFileExpiry("2020-01-01", today)).toBe("EXPIRED");
  });

  it("treats the expiry day itself as still valid, and expiring", () => {
    expect(vendorFileExpiry(today, today)).toBe("EXPIRING");
  });

  it("is EXPIRING up to and including 30 days ahead", () => {
    expect(VENDOR_FILE_EXPIRING_DAYS).toBe(30);
    expect(vendorFileExpiry("2026-12-14", today)).toBe("EXPIRING");
    expect(vendorFileExpiry("2027-01-12", today)).toBe("EXPIRING");
  });

  it("is null from 31 days ahead", () => {
    expect(vendorFileExpiry("2027-01-13", today)).toBeNull();
    expect(vendorFileExpiry("2030-06-30", today)).toBeNull();
  });

  it("counts across a month end and a leap day", () => {
    expect(vendorFileExpiry("2028-03-01", "2028-01-31")).toBe("EXPIRING"); // 30 days with 29 Feb
    expect(vendorFileExpiry("2027-03-03", "2027-01-31")).toBeNull(); // 31 days
  });

  it("is null when a day does not parse", () => {
    expect(vendorFileExpiry("13/12/2026", today)).toBeNull();
    expect(vendorFileExpiry("2026-12-13", "today")).toBeNull();
  });
});

describe("vendor file lists", () => {
  it("labels every source and expiry state", () => {
    expect(VENDOR_DOCUMENT_SOURCES.every((s) => VENDOR_DOCUMENT_SOURCE_LABEL[s])).toBe(true);
    expect(VENDOR_FILE_EXPIRY_STATES.every((s) => VENDOR_FILE_EXPIRY_LABEL[s])).toBe(true);
  });
});
