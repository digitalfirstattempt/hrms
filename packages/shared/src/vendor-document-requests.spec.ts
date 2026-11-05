import { describe, expect, it } from "vitest";
import {
  canWorkVendorDocRequests,
  isVendorDocRequestOpen,
  VENDOR_DOC_REQUEST_KIND_LABEL,
  VENDOR_DOC_REQUEST_KINDS,
  VENDOR_DOC_REQUEST_STATUSES,
  VENDOR_DOC_REQUEST_UPLOAD_STATUSES,
} from "./vendor-document-requests.js";

describe("vendor document requests (D-333)", () => {
  it("labels every kind", () => {
    for (const kind of VENDOR_DOC_REQUEST_KINDS) {
      expect(VENDOR_DOC_REQUEST_KIND_LABEL[kind]).not.toBe("");
    }
  });

  it("is open until accepted or cancelled", () => {
    expect(
      VENDOR_DOC_REQUEST_STATUSES.filter((s) => isVendorDocRequestOpen(s)),
    ).toEqual(["REQUESTED", "SUBMITTED", "CORRECTION_NEEDED"]);
  });

  it("lets the vendor send a file only when staff wait for one", () => {
    expect([...VENDOR_DOC_REQUEST_UPLOAD_STATUSES]).toEqual(["REQUESTED", "CORRECTION_NEEDED"]);
  });

  it("lets only the Owner and Managers act", () => {
    expect(canWorkVendorDocRequests("BOSS")).toBe(true);
    expect(canWorkVendorDocRequests("MANAGER")).toBe(true);
    expect(canWorkVendorDocRequests("ACCOUNTS")).toBe(false);
    expect(canWorkVendorDocRequests("TL")).toBe(false);
    expect(canWorkVendorDocRequests("RECRUITER")).toBe(false);
  });
});
