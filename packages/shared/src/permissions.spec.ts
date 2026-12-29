import { describe, expect, it } from "vitest";
import { ACCOUNTING_EXPORT_ROLES } from "./accounting-export.js";
import {
  PERMISSION_MODULE_KEYS,
  PERMISSION_TARGET_ROLES,
  canManagePermissions,
  defaultPermission,
  isEnforcedPermission,
  isGrantablePermission,
  isPermissionModule,
  permissionActionsOf,
  permissionModuleLabel,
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

  it("T-2135: the asks upward are not the Owner's, whatever an override says; every other action is", () => {
    const notOwner = PERMISSION_MODULE_KEYS.flatMap((module) => permissionActionsOf(module).filter((action) => !resolvePermission({ role: "BOSS", module, action, userEffect: "GRANT" })).map((action) => `${module}.${action}`));
    expect(notOwner).toEqual(["client_billing_rules.create", "stage_requests.create", "feedback.create"]);
  });

  it("T-2135: no action is offered that nobody but the Owner holds, and each module has its own plain label", () => {
    for (const module of PERMISSION_MODULE_KEYS) {
      for (const action of permissionActionsOf(module)) {
        expect(PERMISSION_TARGET_ROLES.some((r) => defaultPermission(r, module, action)), `${module}.${action}`).toBe(true);
      }
      expect(permissionModuleLabel(module)).toMatch(/^[A-Z][A-Za-z -]+$/);
    }
    const labels = PERMISSION_MODULE_KEYS.map(permissionModuleLabel);
    expect(new Set(labels).size).toBe(labels.length);
  });

  it("a client write can only be granted to a role that runs clients", () => {
    for (const action of ["create", "edit", "delete", "approve"] as const) {
      expect(ROLES.filter((r) => isGrantablePermission(r, "clients", action))).toEqual(["BOSS", "MANAGER"]);
    }
    expect(isGrantablePermission("RECRUITER", "clients", "view")).toBe(true);
    expect(isGrantablePermission("TL", "accounting", "export")).toBe(true);
  });

  it("T-2071: interviews, joinings, leads, expenses and tasks hold exactly their old @Roles, and a grant never goes wider", () => {
    const expected: [Parameters<typeof defaultPermission>[1], Parameters<typeof defaultPermission>[2], string[]][] = [
      ["interviews", "view", ["BOSS", "MANAGER", "TL", "RECRUITER"]],
      ["interviews", "edit", ["BOSS", "MANAGER", "TL", "RECRUITER"]],
      ["joinings", "view", ["BOSS", "MANAGER", "TL", "ACCOUNTS"]],
      ["joinings", "create", ["BOSS", "MANAGER", "TL"]],
      ["joinings", "edit", ["BOSS", "MANAGER", "TL"]],
      ["joining_billing", "edit", ["BOSS", "ACCOUNTS"]],
      ["leads", "view", ["BOSS", "MANAGER", "TL"]],
      ["leads", "assign", ["BOSS", "MANAGER", "TL"]],
      ["expenses", "view", ["BOSS", "MANAGER", "ACCOUNTS"]],
      ["expenses", "create", ["BOSS", "MANAGER", "ACCOUNTS"]],
      ["expenses", "approve", ["BOSS", "MANAGER"]],
      ["tasks", "view", ["BOSS", "MANAGER", "TL", "RECRUITER"]],
      ["tasks", "delete", ["BOSS", "MANAGER", "TL", "RECRUITER"]],
    ];
    for (const [module, action, roles] of expected) {
      expect(ROLES.filter((r) => defaultPermission(r, module, action))).toEqual(roles);
      expect(ROLES.filter((r) => isGrantablePermission(r, module, action))).toEqual(roles);
    }
    expect(permissionActionsOf("joining_billing")).toEqual(["edit"]);
    expect(permissionActionsOf("expenses")).toEqual(["view", "create", "approve"]);
  });

  it("T-2125: staff and attendance modules hold exactly their old @Roles, and a grant never goes wider", () => {
    const expected: [Parameters<typeof defaultPermission>[1], Parameters<typeof defaultPermission>[2], string[]][] = [
      ["employees", "create", ["BOSS", "MANAGER"]],
      ["employees", "edit", ["BOSS", "MANAGER"]],
      ["employees", "delete", ["BOSS", "MANAGER"]],
      ["employee_history", "view", ["BOSS", "MANAGER"]],
      ["employee_salary", "edit", ["BOSS", "ACCOUNTS"]],
      ["employee_documents", "create", ["BOSS", "ACCOUNTS"]],
      ["employee_identity", "edit", ["BOSS", "ACCOUNTS"]],
      ["assets", "view", ["BOSS", "MANAGER"]],
      ["assets", "assign", ["BOSS", "MANAGER"]],
      ["deployments", "view", ["BOSS", "MANAGER", "ACCOUNTS"]],
      ["deployments", "edit", ["BOSS", "MANAGER"]],
      ["deployment_settlement", "approve", ["BOSS", "ACCOUNTS"]],
      ["attendance", "view", ["BOSS", "MANAGER", "TL"]],
      ["attendance", "create", ["BOSS", "MANAGER"]],
      ["attendance", "export", ["BOSS", "MANAGER"]],
      ["leaves", "approve", ["BOSS", "MANAGER", "TL"]],
      ["attendance_shortfalls", "view", ["BOSS", "MANAGER", "TL"]],
    ];
    for (const [module, action, roles] of expected) {
      expect(ROLES.filter((r) => defaultPermission(r, module, action))).toEqual(roles);
      expect(ROLES.filter((r) => isGrantablePermission(r, module, action))).toEqual(roles);
    }
    expect(permissionActionsOf("employees")).toEqual(["create", "edit", "delete"]);
    expect(permissionActionsOf("attendance")).toEqual(["view", "create", "export"]);
  });

  it("lists only enforced actions", () => {
    expect(permissionActionsOf("accounting")).toEqual(["export"]);
    expect(isEnforcedPermission("clients", "export")).toBe(false);
    expect(isPermissionModule("nope")).toBe(false);
    // Reading the questions is part of putting a candidate forward, so there is no switch for it (D-22135).
    expect(permissionActionsOf("prescreening")).toEqual(["create", "edit", "delete"]);
    expect(PERMISSION_MODULE_KEYS).toEqual(["clients", "requirements", "candidates", "requirement_history", "vendors", "invoices", "payments", "payroll", "payroll_disbursements", "reports", "report_builder", "interviews", "joinings", "joining_billing", "leads", "expenses", "tasks", "employees", "employee_history", "employee_salary", "employee_documents", "employee_identity", "assets", "deployments", "deployment_settlement", "attendance", "leaves", "attendance_shortfalls", "client_contacts", "client_agreements", "client_documents", "client_commercial", "client_billing_rules", "client_fee_revisions", "client_rate_escalations", "client_escalations", "client_covers", "client_submission_fields", "client_deposits", "invoice_drafts", "invoice_notes", "staffing_extras", "receipts", "collections", "write_offs", "billing_disputes", "vendor_payouts", "vendor_payout_holds", "vendor_recoveries", "vendor_statement", "vendor_documents", "vendor_agreement_terms", "vendor_onboarding", "vendor_registration_links", "vendor_broadcasts", "vendor_tickets", "vendor_visibility", "vendor_covers", "vendor_recruiters", "vendor_logins", "timesheets", "performance", "team_targets", "rewards", "incentives", "incentive_forecast", "incentive_payments", "incentive_rules", "daily_counts", "meetings", "announcements", "policies", "policy_records", "payroll_settings", "stage_requests", "replacement_cases", "replacement_reminders", "prescreening", "rejection_reasons", "candidate_merge", "reengagement", "feedback", "accounting"]);
  });
});
