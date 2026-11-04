import { describe, expect, it } from "vitest";
import {
  VENDOR_DOCUMENT_DEFAULT_INTERVAL_DAYS,
  VENDOR_DOCUMENT_KINDS,
  vendorDocumentState,
} from "./vendor-documents.js";

describe("vendor document state (D-249)", () => {
  it("is current before the review day", () => {
    expect(vendorDocumentState("2026-11-10", null, "2026-11-09")).toBe(
      "CURRENT",
    );
  });

  it("is due on the review day and after", () => {
    expect(vendorDocumentState("2026-11-10", null, "2026-11-10")).toBe("DUE");
    expect(vendorDocumentState("2026-11-10", null, "2026-12-01")).toBe("DUE");
  });

  it("is expired only after the expiry day, due on it", () => {
    expect(vendorDocumentState("2026-11-10", "2026-11-10", "2026-11-10")).toBe(
      "DUE",
    );
    expect(vendorDocumentState("2026-11-10", "2026-11-10", "2026-11-11")).toBe(
      "EXPIRED",
    );
  });

  it("gives every kind a default interval", () => {
    for (const kind of VENDOR_DOCUMENT_KINDS)
      expect(VENDOR_DOCUMENT_DEFAULT_INTERVAL_DAYS[kind]).toBeGreaterThan(0);
  });
});
