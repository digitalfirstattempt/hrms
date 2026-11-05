import { describe, expect, it } from "vitest";
import { ROLES } from "./roles.js";
import { MFA_EVENT_KINDS, MFA_EVENT_LABEL, MFA_REQUIRED_ROLES, mfaRequiredForRole } from "./mfa.js";

describe("mfa", () => {
  it("requires the roles that see money, pay or every record, and no one else", () => {
    expect(MFA_REQUIRED_ROLES).toEqual(["BOSS", "MANAGER", "ACCOUNTS"]);
    expect(ROLES.filter(mfaRequiredForRole)).toEqual(["BOSS", "MANAGER", "ACCOUNTS"]);
    expect(mfaRequiredForRole("RECRUITER")).toBe(false);
    expect(mfaRequiredForRole("TL")).toBe(false);
  });

  it("labels every event kind", () => {
    for (const kind of MFA_EVENT_KINDS) expect(MFA_EVENT_LABEL[kind]).toBeTruthy();
  });
});
