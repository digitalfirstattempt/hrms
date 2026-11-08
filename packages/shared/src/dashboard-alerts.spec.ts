import { describe, expect, it } from "vitest";
import { ALERT_ITEMS_MAX, ALERT_KINDS, ALERTS, alertsForRole, clientAlertHref } from "./dashboard-alerts.js";
import { canAccess, findNavItem } from "./nav.js";
import { ROLES, type Role } from "./roles.js";

describe("alertsForRole", () => {
  // Who gets which alert. A change is a deliberate access change.
  const expected: Record<Role, string[]> = {
    BOSS: ["INVOICES_TO_RAISE", "BILLING_DUE", "FEEDBACK_TO_REVIEW", "JOININGS_TOMORROW", "INTERVIEWS_TO_UPDATE", "VENDOR_PAYOUTS_DUE", "VENDOR_LIABILITIES_TO_RECORD", "POLICIES_TO_READ", "CLIENT_ESCALATIONS_OPEN", "AGREEMENT_RENEWALS_OPEN", "RATE_ESCALATIONS_DUE", "FEE_REVISIONS_PENDING", "FUNDING_SHORTAGES"],
    MANAGER: ["FEEDBACK_TO_REVIEW", "JOININGS_TOMORROW", "INTERVIEWS_TO_UPDATE", "POLICIES_TO_READ", "CLIENT_ESCALATIONS_OPEN", "AGREEMENT_RENEWALS_OPEN", "RATE_ESCALATIONS_DUE", "FEE_REVISIONS_PENDING"],
    TL: ["FEEDBACK_TO_REVIEW", "JOININGS_TOMORROW", "INTERVIEWS_TO_UPDATE", "POLICIES_TO_READ"],
    RECRUITER: ["INTERVIEWS_TO_UPDATE", "POLICIES_TO_READ"],
    ACCOUNTS: ["INVOICES_TO_RAISE", "BILLING_DUE", "VENDOR_PAYOUTS_DUE", "VENDOR_LIABILITIES_TO_RECORD", "POLICIES_TO_READ", "FUNDING_SHORTAGES"],
  };

  for (const role of ROLES) {
    it(`gives ${role} ${expected[role].join(", ")}`, () => {
      expect(alertsForRole(role)).toEqual(expected[role]);
    });
  }

  it("never links a role to a page it can't open", () => {
    for (const role of ROLES) {
      for (const kind of alertsForRole(role)) {
        const item = findNavItem(ALERTS[kind].slug);
        expect(item && canAccess(role, item)).toBe(true);
      }
    }
  });

  it("links every alert to its own module with a label and a role list", () => {
    for (const kind of ALERT_KINDS) {
      const { label, slug, href, roles } = ALERTS[kind];
      expect(label.length).toBeGreaterThan(0);
      expect(findNavItem(slug)).toBeDefined();
      expect(href.startsWith(`/${slug}`)).toBe(true);
      expect(roles.length).toBeGreaterThan(0);
    }
  });
});

describe("clientAlertHref", () => {
  it("opens the client's sheet on the Clients page", () => {
    expect(clientAlertHref("c-1")).toBe("/clients?open=c-1");
    expect(ALERT_ITEMS_MAX).toBeGreaterThan(0);
  });
});
