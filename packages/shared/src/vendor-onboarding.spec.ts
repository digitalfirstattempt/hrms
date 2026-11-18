import { describe, expect, it } from "vitest";
import { VENDOR_ONBOARDING_STATES, VENDOR_ONBOARDING_STATE_HINT, VENDOR_PORTAL_ONBOARDING_STATES, vendorOnboardingHint } from "./vendor-onboarding.js";

describe("vendorOnboardingHint", () => {
  it("is the plain hint for every state when the vendor is active or a draft", () => {
    for (const state of VENDOR_ONBOARDING_STATES) {
      expect(vendorOnboardingHint(state, "ACTIVE")).toBe(VENDOR_ONBOARDING_STATE_HINT[state]);
      expect(vendorOnboardingHint(state, null)).toBe(VENDOR_ONBOARDING_STATE_HINT[state]);
    }
  });

  it("says an approved vendor that is not active cannot simply be given jobs", () => {
    for (const status of ["ON_HOLD", "INACTIVE", "SUSPENDED"] as const) {
      const hint = vendorOnboardingHint("APPROVED", status);
      expect(hint).toContain("not active");
      expect(hint).not.toBe(VENDOR_ONBOARDING_STATE_HINT.APPROVED);
    }
    expect(vendorOnboardingHint("APPROVED", "SUSPENDED")).toContain("suspended");
  });

  it("leaves the other states' hints alone whatever the vendor status", () => {
    expect(vendorOnboardingHint("REJECTED", "SUSPENDED")).toBe(VENDOR_ONBOARDING_STATE_HINT.REJECTED);
  });
});

describe("VENDOR_PORTAL_ONBOARDING_STATES", () => {
  it("is every state a vendor can be in: all but Draft, which has no vendor yet", () => {
    expect([...VENDOR_PORTAL_ONBOARDING_STATES]).toEqual(["NOT_SUBMITTED", "SUBMITTED", "IN_VERIFICATION", "CORRECTION", "APPROVED", "REJECTED"]);
  });
});
