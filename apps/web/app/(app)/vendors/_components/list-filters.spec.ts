import { describe, expect, it } from "vitest";
import { VENDOR_PANEL_KEYS, vendorPanelCount } from "./list-filters";

const NONE = { verification: undefined, specialty: undefined, reviewDue: undefined, filesWaiting: undefined, recruiter: undefined, ownerId: undefined, customField: undefined };

describe("vendorPanelCount", () => {
  it("is 0 with no panel filter set", () => {
    expect(vendorPanelCount(NONE)).toBe(0);
  });

  it("counts review, specialty, recruiter and manager", () => {
    expect(vendorPanelCount({ ...NONE, verification: "VERIFIED", specialty: "IT", recruiter: "u1", ownerId: "m1" })).toBe(4);
  });

  it("counts the document review select once for review due or files waiting", () => {
    expect(vendorPanelCount({ ...NONE, reviewDue: true })).toBe(1);
    expect(vendorPanelCount({ ...NONE, filesWaiting: true })).toBe(1);
    expect(vendorPanelCount({ ...NONE, reviewDue: true, filesWaiting: true })).toBe(1);
  });

  it("counts the Unmapped recruiter choice", () => {
    expect(vendorPanelCount({ ...NONE, recruiter: "unmapped" })).toBe(1);
  });

  it("all filters together make 6", () => {
    expect(vendorPanelCount({ verification: "PENDING", specialty: "IT", reviewDue: undefined, filesWaiting: true, recruiter: "u1", ownerId: "m1", customField: "f1" })).toBe(6);
  });
});

describe("VENDOR_PANEL_KEYS", () => {
  it("clears both document review keys and never search or status", () => {
    expect(VENDOR_PANEL_KEYS).toContain("reviewDue");
    expect(VENDOR_PANEL_KEYS).toContain("filesWaiting");
    expect(VENDOR_PANEL_KEYS).toContain("field");
    expect(VENDOR_PANEL_KEYS).toContain("fieldValue");
    expect(VENDOR_PANEL_KEYS).not.toContain("q");
    expect(VENDOR_PANEL_KEYS).not.toContain("status");
  });
});
