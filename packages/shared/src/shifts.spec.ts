import { describe, expect, it } from "vitest";
import { ROLES } from "./roles.js";
import {
  canManageShiftTemplates,
  isShiftExempt,
  OUTSIDE_SHIFT,
  SHIFT_EXEMPT_ROLES,
  SHIFT_TEMPLATE_ROLES,
} from "./shifts.js";

describe("isShiftExempt", () => {
  it("exempts the Owner so they can always sign in to set everyone's shift", () => {
    expect(isShiftExempt("BOSS")).toBe(true);
  });

  it.each(["MANAGER", "TL", "RECRUITER", "ACCOUNTS"] as const)("holds a %s to their shift", (role) => {
    expect(isShiftExempt(role)).toBe(false);
  });

  it("agrees with SHIFT_EXEMPT_ROLES for every role", () => {
    for (const role of ROLES) {
      expect(isShiftExempt(role)).toBe((SHIFT_EXEMPT_ROLES as readonly string[]).includes(role));
    }
  });

  it("exempts only the Owner", () => {
    expect([...SHIFT_EXEMPT_ROLES]).toEqual(["BOSS"]);
    expect(ROLES.filter(isShiftExempt)).toEqual(["BOSS"]);
  });
});

describe("canManageShiftTemplates", () => {
  it("allows only Owner to manage shift templates", () => {
    expect([...SHIFT_TEMPLATE_ROLES]).toEqual(["BOSS"]);
    expect(ROLES.filter(canManageShiftTemplates)).toEqual(["BOSS"]);
  });
});

describe("OUTSIDE_SHIFT", () => {
  it("is the code both apps match on", () => {
    expect(OUTSIDE_SHIFT).toBe("OUTSIDE_SHIFT");
  });
});

describe("canManageShiftTemplates", () => {
  it("allows only BOSS to manage shift templates", () => {
    expect(canManageShiftTemplates("BOSS")).toBe(true);
    expect(canManageShiftTemplates("MANAGER")).toBe(false);
    expect(canManageShiftTemplates("TL")).toBe(false);
    expect(canManageShiftTemplates("RECRUITER")).toBe(false);
    expect(canManageShiftTemplates("ACCOUNTS")).toBe(false);
  });
});
