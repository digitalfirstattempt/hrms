import { describe, expect, it } from "vitest";
import { VENDOR_AGREEMENT_DEFAULT_BODY } from "./vendor-agreement.js";

// T-2567, T-2508da: the vendor accepts this text itself, and every agency's vendors read it.
describe("VENDOR_AGREEMENT_DEFAULT_BODY", () => {
  it("speaks to the vendor, names no agency and keeps the three terms", () => {
    expect(VENDOR_AGREEMENT_DEFAULT_BODY).toMatch(/^By accepting this agreement you agree/);
    expect(VENDOR_AGREEMENT_DEFAULT_BODY).not.toMatch(/First Attempt|this vendor|the vendor has/);
    expect(VENDOR_AGREEMENT_DEFAULT_BODY).toContain("only with their consent");
    expect(VENDOR_AGREEMENT_DEFAULT_BODY).toContain("only for the roles shared with you");
    expect(VENDOR_AGREEMENT_DEFAULT_BODY).toContain("under the agreed payout terms");
  });
});
