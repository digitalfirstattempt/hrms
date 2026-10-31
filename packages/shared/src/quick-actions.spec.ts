import { describe, expect, it } from "vitest";
import { canWriteInvoices } from "./invoices.js";
import { findNavItem, canAccess } from "./nav.js";
import { QUICK_ACTION_ROLES, QUICK_ACTION_SLUG, QUICK_ACTIONS, quickActionsForRole } from "./quick-actions.js";
import { canManage, ROLES, type Role } from "./roles.js";
import { canWriteVendors } from "./vendors.js";

describe("quickActionsForRole", () => {
  // Who gets which button. A change is a deliberate access change: the API's `@Roles` on each create route too.
  const expected: Record<Role, string[]> = {
    BOSS: ["ADD_REQUIREMENT", "ADD_CANDIDATE", "SCHEDULE_INTERVIEW", "RAISE_INVOICE", "ADD_VENDOR"],
    MANAGER: ["ADD_REQUIREMENT", "ADD_CANDIDATE", "SCHEDULE_INTERVIEW", "ADD_VENDOR"],
    TL: ["ADD_CANDIDATE", "SCHEDULE_INTERVIEW"],
    RECRUITER: ["ADD_CANDIDATE", "SCHEDULE_INTERVIEW"],
    ACCOUNTS: ["RAISE_INVOICE"],
  };

  for (const role of ROLES) {
    it(`gives ${role} ${expected[role].join(", ")}`, () => {
      expect(quickActionsForRole(role)).toEqual(expected[role]);
    });
  }

  it("follows the topic role predicates", () => {
    for (const role of ROLES) {
      const actions = quickActionsForRole(role);
      expect(actions.includes("ADD_REQUIREMENT")).toBe(canManage(role));
      expect(actions.includes("RAISE_INVOICE")).toBe(canWriteInvoices(role));
      expect(actions.includes("ADD_VENDOR")).toBe(canWriteVendors(role));
    }
  });

  it("never offers a module the role can't open", () => {
    for (const role of ROLES) {
      for (const action of quickActionsForRole(role)) {
        const item = findNavItem(QUICK_ACTION_SLUG[action]);
        expect(item && canAccess(role, item)).toBe(true);
      }
    }
  });

  it("names a module and a role list for every action", () => {
    for (const action of QUICK_ACTIONS) {
      expect(findNavItem(QUICK_ACTION_SLUG[action])).toBeDefined();
      expect(QUICK_ACTION_ROLES[action].length).toBeGreaterThan(0);
    }
  });
});
