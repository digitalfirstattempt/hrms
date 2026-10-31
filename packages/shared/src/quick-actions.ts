import { canAccess, findNavItem } from "./nav.js";
import { INVOICE_WRITE_ROLES } from "./invoices.js";
import { MANAGEMENT_ROLES, RECRUITING_ROLES, type Role } from "./roles.js";
import { VENDOR_WRITE_ROLES } from "./vendors.js";

/**
 * Dashboard quick actions (T-777, F-015): one-click buttons that open a module's create form. Each action is the
 * module it opens (`slug`, a `NavItem`) plus the roles whose API create route accepts them. Roles only hide the
 * button; the API checks again.
 */
export const QUICK_ACTIONS = ["ADD_REQUIREMENT", "ADD_CANDIDATE", "SCHEDULE_INTERVIEW", "RAISE_INVOICE", "ADD_VENDOR"] as const;
export type QuickAction = (typeof QUICK_ACTIONS)[number];

export const QUICK_ACTION_LABEL: Record<QuickAction, string> = {
  ADD_REQUIREMENT: "Add requirement",
  ADD_CANDIDATE: "Add candidate",
  SCHEDULE_INTERVIEW: "Schedule interview",
  RAISE_INVOICE: "Raise invoice",
  ADD_VENDOR: "Add vendor",
};

/** The module (`NavItem.slug`) whose create form each action opens. */
export const QUICK_ACTION_SLUG: Record<QuickAction, string> = {
  ADD_REQUIREMENT: "requirements",
  ADD_CANDIDATE: "candidates",
  SCHEDULE_INTERVIEW: "interviews",
  RAISE_INVOICE: "invoices",
  ADD_VENDOR: "vendors",
};

/** Who the API lets create: `POST /requirements`, `/candidates`, `/interviews`, `/invoices`, `/vendors`. */
export const QUICK_ACTION_ROLES: Record<QuickAction, readonly Role[]> = {
  ADD_REQUIREMENT: MANAGEMENT_ROLES,
  ADD_CANDIDATE: RECRUITING_ROLES,
  SCHEDULE_INTERVIEW: RECRUITING_ROLES,
  RAISE_INVOICE: INVOICE_WRITE_ROLES,
  ADD_VENDOR: VENDOR_WRITE_ROLES,
};

/** The URL parameter that makes a module's page open its create form (`/vendors?new=1`). */
export const QUICK_ACTION_PARAM = "new";

/** The actions `role` may use, in `QUICK_ACTIONS` order: the role writes, and the module is in its nav. */
export function quickActionsForRole(role: Role): QuickAction[] {
  return QUICK_ACTIONS.filter((action) => {
    const item = findNavItem(QUICK_ACTION_SLUG[action]);
    return QUICK_ACTION_ROLES[action].includes(role) && item !== undefined && canAccess(role, item);
  });
}
