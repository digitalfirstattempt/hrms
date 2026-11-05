import { describe, expect, it } from "vitest";
import { ROLES } from "./roles.js";
import {
  CLIENT_ONBOARDING_DOCUMENT_KINDS,
  CLIENT_ONBOARDING_DOCUMENT_KIND_LABEL,
  CLIENT_ONBOARDING_ROLES,
  CLIENT_ONBOARDING_STATUSES,
  CLIENT_ONBOARDING_STATUS_LABEL,
  canManageClientOnboarding,
  clientOnboardingCode,
} from "./client-onboarding.js";

describe("client onboarding", () => {
  it("labels every status and document kind", () => {
    for (const s of CLIENT_ONBOARDING_STATUSES) expect(CLIENT_ONBOARDING_STATUS_LABEL[s]).toBeTruthy();
    for (const k of CLIENT_ONBOARDING_DOCUMENT_KINDS) expect(CLIENT_ONBOARDING_DOCUMENT_KIND_LABEL[k]).toBeTruthy();
  });

  it("lets only the Owner and Managers manage it", () => {
    expect([...CLIENT_ONBOARDING_ROLES].sort()).toEqual(["BOSS", "MANAGER"]);
    expect(ROLES.filter(canManageClientOnboarding).sort()).toEqual(["BOSS", "MANAGER"]);
  });

  it("pads the code to four digits", () => {
    expect(clientOnboardingCode(7)).toBe("ONB-0007");
    expect(clientOnboardingCode(12345)).toBe("ONB-12345");
  });
});
