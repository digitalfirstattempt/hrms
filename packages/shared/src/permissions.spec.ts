import { describe, expect, it } from "vitest";
import { ACCOUNTING_EXPORT_ROLES } from "./accounting-export.js";
import {
  PERMISSION_MODULE_KEYS,
  canManagePermissions,
  defaultPermission,
  isEnforcedPermission,
  isPermissionModule,
  permissionActionsOf,
  resolvePermission,
} from "./permissions.js";
import { ROLES } from "./roles.js";

describe("permissions", () => {
  it("only the Owner builds permissions", () => {
    expect(ROLES.filter(canManagePermissions)).toEqual(["BOSS"]);
  });

  it("defaults match today's clients and export access", () => {
    expect(defaultPermission("TL", "clients", "view")).toBe(true);
    expect(defaultPermission("TL", "clients", "edit")).toBe(false);
    expect(defaultPermission("MANAGER", "clients", "approve")).toBe(true);
    for (const role of ROLES) {
      expect(defaultPermission(role, "accounting", "export")).toBe(ACCOUNTING_EXPORT_ROLES.some((r) => r === role));
    }
  });

  it("a person's override beats the role's, which beats the default", () => {
    const base = { role: "TL", module: "clients", action: "edit" } as const;
    expect(resolvePermission(base)).toBe(false);
    expect(resolvePermission({ ...base, roleEffect: "GRANT" })).toBe(true);
    expect(resolvePermission({ ...base, roleEffect: "GRANT", userEffect: "DENY" })).toBe(false);
    expect(resolvePermission({ role: "MANAGER", module: "clients", action: "edit", userEffect: "DENY" })).toBe(false);
  });

  it("the Owner always holds everything", () => {
    expect(resolvePermission({ role: "BOSS", module: "clients", action: "edit", roleEffect: "DENY", userEffect: "DENY" })).toBe(true);
  });

  it("lists only enforced actions", () => {
    expect(permissionActionsOf("accounting")).toEqual(["export"]);
    expect(isEnforcedPermission("clients", "export")).toBe(false);
    expect(isPermissionModule("nope")).toBe(false);
    expect(PERMISSION_MODULE_KEYS).toEqual(["clients", "accounting"]);
  });
});
