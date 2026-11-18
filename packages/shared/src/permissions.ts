import { LEADERSHIP_TL_ACCOUNTS, type Role } from "./roles.js";
import { ACCOUNTING_EXPORT_ROLES } from "./accounting-export.js";
import { ASSET_ROLES } from "./assets.js";
import { ATTENDANCE_EXPORT_ROLES, ATTENDANCE_IMPORT_ROLES, ATTENDANCE_LEAD_ROLES } from "./attendance.js";
import { SETTLEMENT_ROLES } from "./deployments.js";
import { EMPLOYEE_DOCUMENT_ROLES } from "./employee-documents.js";
import { IDENTITY_ROLES } from "./employee-identity.js";
import { SALARY_ROLES } from "./employees.js";
import { INVOICE_WRITE_ROLES } from "./invoices.js";
import { JOINING_READ_ROLES, JOINING_WRITE_ROLES } from "./joinings.js";
import { DISBURSEMENT_ROLES } from "./payroll-disbursement.js";
import { BUILDER_ROLES } from "./report-builder.js";
import { REQUIREMENT_APPROVE_ROLES, REQUIREMENT_ASSIGN_ROLES } from "./requirements.js";
import { VENDOR_PAYOUT_READ_ROLES, VENDOR_WRITE_ROLES } from "./vendors.js";

/**
 * Granular permission builder (T-864, F-131, D-661). A route says which module and action it is
 * (`@RequirePermission('clients', 'edit')`); this file is the one place that says which roles hold that
 * action by default. The Owner (and only the Owner) then adds overrides, per role or per person: GRANT
 * gives an action the default withholds, DENY takes one the default gives. Data scope never widens: a
 * grant lets a person call the route, the rows they see are still their scope.
 */

/** Who builds permissions: the Owner only (F-131: "users cannot grant permissions"). */
export const PERMISSION_ADMIN_ROLES = ["BOSS"] as const satisfies readonly Role[];

export function canManagePermissions(role: Role): boolean {
  return PERMISSION_ADMIN_ROLES.some((r) => r === role);
}

export const PERMISSION_ACTIONS = ["view", "create", "edit", "delete", "approve", "assign", "export"] as const;
export type PermissionAction = (typeof PERMISSION_ACTIONS)[number];

export const PERMISSION_ACTION_LABEL: Record<PermissionAction, string> = {
  view: "View",
  create: "Create",
  edit: "Edit",
  delete: "Delete",
  approve: "Approve",
  assign: "Assign",
  export: "Export",
};

/** An override either gives the action (GRANT) or takes it away (DENY). No row = the module's default. Prisma enum `PermissionEffect`. */
export const PERMISSION_EFFECTS = ["GRANT", "DENY"] as const;
export type PermissionEffect = (typeof PERMISSION_EFFECTS)[number];

export const PERMISSION_EFFECT_LABEL: Record<PermissionEffect, string> = {
  GRANT: "Allowed",
  DENY: "Blocked",
};

/** The roles of the Interviews and Tasks `NavItem`s (Owner, Manager, TL, Recruiter). */
const PIPELINE_ROLES = ["BOSS", "MANAGER", "TL", "RECRUITER"] as const satisfies readonly Role[];
/** The roles of the Leads `NavItem` (Owner, Manager, TL). */
const LEAD_ROLES = ["BOSS", "MANAGER", "TL"] as const satisfies readonly Role[];
/** The roles of the Expenses `NavItem` (Owner, Manager, Accounts); only the Owner and a Manager decide. */
const EXPENSE_ROLES = ["BOSS", "MANAGER", "ACCOUNTS"] as const satisfies readonly Role[];
const EXPENSE_DECIDE_ROLES = ["BOSS", "MANAGER"] as const satisfies readonly Role[];
/** Staff writes and their change log (Owner, Manager), limited to `userEditScope` in the service. */
const STAFF_WRITE_ROLES = ["BOSS", "MANAGER"] as const satisfies readonly Role[];
/** Who reads deployments (Owner, Manager, Accounts); only the Owner and a Manager write them. */
const DEPLOYMENT_READ_ROLES = ["BOSS", "MANAGER", "ACCOUNTS"] as const satisfies readonly Role[];
const DEPLOYMENT_WRITE_ROLES = ["BOSS", "MANAGER"] as const satisfies readonly Role[];

/** Every action of `actions` held (and grantable) by `roles` alone: the module's old `@Roles`, nothing wider (T-2071, D-2330). */
function sameRoles<A extends PermissionAction, R extends readonly Role[]>(
  roles: R,
  ...actions: A[]
): Record<A, R> {
  return Object.fromEntries(actions.map((action) => [action, roles])) as Record<A, R>;
}

/** The roles of the Reports `NavItem` (Owner, Manager, TL, Accounts). */
const REPORT_AREA_ROLES = LEADERSHIP_TL_ACCOUNTS;

type ModuleDefinition = {
  label: string;
  /** Only the actions a route of the module enforces are listed; each lists the roles that hold it with no override. */
  defaults: Partial<Record<PermissionAction, readonly Role[]>>;
  /**
   * Actions a GRANT cannot reach every role with: the role cannot use it (a TL cannot run a client, so "create client" is
   * always refused). Listed per action; an action not listed here can be granted to any role. DENY is always allowed.
   */
  grantable?: Partial<Record<PermissionAction, readonly Role[]>>;
};

/**
 * The modules whose routes enforce permissions. Adding a module is an entry here plus `@RequirePermission` on its
 * routes (`apps/api/CLAUDE.md` → Permissions); an action no route enforces is not listed, so the builder never
 * offers a switch that does nothing. A route marked `@RequirePermission` carries no `@Roles`: the roles below are its roles.
 */
export const PERMISSION_MODULES = {
  clients: {
    label: "Clients",
    defaults: {
      view: ["BOSS", "MANAGER", "TL", "ACCOUNTS"],
      create: ["BOSS", "MANAGER"],
      edit: ["BOSS", "MANAGER"],
      delete: ["BOSS", "MANAGER"],
      approve: ["BOSS", "MANAGER"],
    },
    // Writes act on the caller's own clients only (D-661), and only an Owner or Manager runs clients, so a grant of a
    // write to anyone else could never succeed.
    grantable: {
      create: ["BOSS", "MANAGER"],
      edit: ["BOSS", "MANAGER"],
      delete: ["BOSS", "MANAGER"],
      approve: ["BOSS", "MANAGER"],
    },
  },
  requirements: {
    label: "Requirements",
    defaults: {
      view: ["BOSS", "MANAGER", "TL", "RECRUITER"],
      create: VENDOR_WRITE_ROLES,
      edit: VENDOR_WRITE_ROLES,
      delete: VENDOR_WRITE_ROLES,
      approve: REQUIREMENT_APPROVE_ROLES,
      assign: REQUIREMENT_ASSIGN_ROLES,
    },
    // Writes follow the requirement's own manager scope in the service, so a grant to another role could never succeed.
    grantable: {
      create: VENDOR_WRITE_ROLES,
      edit: VENDOR_WRITE_ROLES,
      delete: VENDOR_WRITE_ROLES,
      approve: REQUIREMENT_APPROVE_ROLES,
      assign: REQUIREMENT_ASSIGN_ROLES,
    },
  },
  candidates: {
    label: "Candidates",
    defaults: {
      view: ["BOSS", "MANAGER", "TL", "RECRUITER"],
      create: ["BOSS", "MANAGER", "TL", "RECRUITER"],
      edit: ["BOSS", "MANAGER", "TL", "RECRUITER"],
      delete: ["BOSS", "MANAGER", "TL", "RECRUITER"],
    },
    // Candidate rows follow the caller's record scope; Accounts see none, so a grant to them could never succeed.
    grantable: {
      view: ["BOSS", "MANAGER", "TL", "RECRUITER"],
      create: ["BOSS", "MANAGER", "TL", "RECRUITER"],
      edit: ["BOSS", "MANAGER", "TL", "RECRUITER"],
      delete: ["BOSS", "MANAGER", "TL", "RECRUITER"],
    },
  },
  requirement_history: {
    label: "Requirement change history",
    defaults: { view: REQUIREMENT_ASSIGN_ROLES },
    grantable: { view: REQUIREMENT_ASSIGN_ROLES },
  },
  vendors: {
    label: "Vendors",
    defaults: {
      view: VENDOR_PAYOUT_READ_ROLES,
      create: VENDOR_WRITE_ROLES,
      edit: VENDOR_WRITE_ROLES,
      delete: VENDOR_WRITE_ROLES,
      approve: VENDOR_WRITE_ROLES,
      assign: VENDOR_WRITE_ROLES,
      export: VENDOR_PAYOUT_READ_ROLES,
    },
    grantable: {
      view: VENDOR_PAYOUT_READ_ROLES,
      create: VENDOR_WRITE_ROLES,
      edit: VENDOR_WRITE_ROLES,
      delete: VENDOR_WRITE_ROLES,
      approve: VENDOR_WRITE_ROLES,
      assign: VENDOR_WRITE_ROLES,
      export: VENDOR_PAYOUT_READ_ROLES,
    },
  },
  invoices: {
    label: "Invoices",
    defaults: {
      view: VENDOR_PAYOUT_READ_ROLES,
      create: INVOICE_WRITE_ROLES,
      delete: INVOICE_WRITE_ROLES,
    },
    grantable: {
      view: VENDOR_PAYOUT_READ_ROLES,
      create: INVOICE_WRITE_ROLES,
      delete: INVOICE_WRITE_ROLES,
    },
  },
  payments: {
    label: "Payments",
    defaults: {
      view: VENDOR_PAYOUT_READ_ROLES,
      create: INVOICE_WRITE_ROLES,
      delete: INVOICE_WRITE_ROLES,
    },
    grantable: {
      view: VENDOR_PAYOUT_READ_ROLES,
      create: INVOICE_WRITE_ROLES,
      delete: INVOICE_WRITE_ROLES,
    },
  },
  payroll: {
    label: "Payroll",
    defaults: {
      view: SALARY_ROLES,
      create: SALARY_ROLES,
      delete: SALARY_ROLES,
      export: SALARY_ROLES,
    },
    // Reachable only by the Owner and Accounts (rows follow `payslipScope`), so a grant to another role could never succeed.
    grantable: {
      view: SALARY_ROLES,
      create: SALARY_ROLES,
      delete: SALARY_ROLES,
      export: SALARY_ROLES,
    },
  },
  payroll_disbursements: {
    label: "Salary disbursements",
    defaults: {
      view: DISBURSEMENT_ROLES,
      create: DISBURSEMENT_ROLES,
      approve: DISBURSEMENT_ROLES,
      delete: DISBURSEMENT_ROLES,
      export: DISBURSEMENT_ROLES,
    },
    // Reachable only by the Owner and Accounts (rows follow `payslipScope`), so a grant to another role could never succeed.
    grantable: {
      view: DISBURSEMENT_ROLES,
      create: DISBURSEMENT_ROLES,
      approve: DISBURSEMENT_ROLES,
      delete: DISBURSEMENT_ROLES,
      export: DISBURSEMENT_ROLES,
    },
  },
  reports: {
    label: "Reports",
    defaults: {
      view: REPORT_AREA_ROLES,
      export: REPORT_AREA_ROLES,
    },
    // Which roles open which report stays `REPORT_ROLES` in the service; a grant never goes beyond the Reports page roles.
    grantable: {
      view: REPORT_AREA_ROLES,
      export: REPORT_AREA_ROLES,
    },
  },
  report_builder: {
    label: "Report builder",
    defaults: {
      view: BUILDER_ROLES,
      export: BUILDER_ROLES,
    },
    grantable: {
      view: BUILDER_ROLES,
      export: BUILDER_ROLES,
    },
  },
  // T-2071 part A (D-2330): defaults are the controllers' old `@Roles` and a GRANT never reaches a role outside them
  // (the services' scopes return nothing, or the wrong rows, for those roles), so on these modules the builder blocks.
  interviews: {
    label: "Interviews",
    defaults: sameRoles(PIPELINE_ROLES, "view", "create", "edit"),
    grantable: sameRoles(PIPELINE_ROLES, "view", "create", "edit"),
  },
  joinings: {
    label: "Joinings",
    defaults: {
      ...sameRoles(JOINING_READ_ROLES, "view"),
      ...sameRoles(JOINING_WRITE_ROLES, "create", "edit"),
    },
    grantable: {
      ...sameRoles(JOINING_READ_ROLES, "view"),
      ...sameRoles(JOINING_WRITE_ROLES, "create", "edit"),
    },
  },
  joining_billing: {
    label: "Joining billing days",
    defaults: sameRoles(INVOICE_WRITE_ROLES, "edit"),
    grantable: sameRoles(INVOICE_WRITE_ROLES, "edit"),
  },
  leads: {
    label: "Leads",
    defaults: sameRoles(LEAD_ROLES, "view", "create", "edit", "delete", "assign"),
    grantable: sameRoles(LEAD_ROLES, "view", "create", "edit", "delete", "assign"),
  },
  expenses: {
    label: "Expenses",
    defaults: { ...sameRoles(EXPENSE_ROLES, "view", "create"), ...sameRoles(EXPENSE_DECIDE_ROLES, "approve") },
    grantable: { ...sameRoles(EXPENSE_ROLES, "view", "create"), ...sameRoles(EXPENSE_DECIDE_ROLES, "approve") },
  },
  tasks: {
    label: "Tasks",
    defaults: sameRoles(PIPELINE_ROLES, "view", "create", "edit", "delete"),
    grantable: sameRoles(PIPELINE_ROLES, "view", "create", "edit", "delete"),
  },
  // T-2071 part B (T-2125, D-2340): the same rule for staff and attendance. Routes that had no `@Roles` (the directory,
  // own documents and identity, own attendance, breaks and leaves) stay open to every role and are not listed; the
  // Owner-only record access stays `@Roles('BOSS')` (nothing to switch for a role that cannot be overridden).
  employees: {
    label: "Employees",
    defaults: sameRoles(STAFF_WRITE_ROLES, "create", "edit", "delete"),
    grantable: sameRoles(STAFF_WRITE_ROLES, "create", "edit", "delete"),
  },
  employee_history: {
    label: "Employee change history",
    defaults: sameRoles(STAFF_WRITE_ROLES, "view"),
    grantable: sameRoles(STAFF_WRITE_ROLES, "view"),
  },
  employee_salary: {
    label: "Employee salary",
    defaults: sameRoles(SALARY_ROLES, "edit"),
    grantable: sameRoles(SALARY_ROLES, "edit"),
  },
  employee_documents: {
    label: "Employee documents",
    defaults: sameRoles(EMPLOYEE_DOCUMENT_ROLES, "create", "delete"),
    grantable: sameRoles(EMPLOYEE_DOCUMENT_ROLES, "create", "delete"),
  },
  employee_identity: {
    label: "Employee identity details",
    defaults: sameRoles(IDENTITY_ROLES, "edit"),
    grantable: sameRoles(IDENTITY_ROLES, "edit"),
  },
  assets: {
    label: "Assets",
    defaults: sameRoles(ASSET_ROLES, "view", "create", "delete", "assign"),
    grantable: sameRoles(ASSET_ROLES, "view", "create", "delete", "assign"),
  },
  deployments: {
    label: "Deployments",
    defaults: { ...sameRoles(DEPLOYMENT_READ_ROLES, "view"), ...sameRoles(DEPLOYMENT_WRITE_ROLES, "create", "edit") },
    grantable: { ...sameRoles(DEPLOYMENT_READ_ROLES, "view"), ...sameRoles(DEPLOYMENT_WRITE_ROLES, "create", "edit") },
  },
  deployment_settlement: {
    label: "Full and final settlement",
    defaults: sameRoles(SETTLEMENT_ROLES, "view", "create", "approve"),
    grantable: sameRoles(SETTLEMENT_ROLES, "view", "create", "approve"),
  },
  attendance: {
    label: "Team attendance",
    defaults: {
      ...sameRoles(ATTENDANCE_LEAD_ROLES, "view"),
      ...sameRoles(ATTENDANCE_IMPORT_ROLES, "create"),
      ...sameRoles(ATTENDANCE_EXPORT_ROLES, "export"),
    },
    grantable: {
      ...sameRoles(ATTENDANCE_LEAD_ROLES, "view"),
      ...sameRoles(ATTENDANCE_IMPORT_ROLES, "create"),
      ...sameRoles(ATTENDANCE_EXPORT_ROLES, "export"),
    },
  },
  leaves: {
    label: "Leave approval",
    defaults: sameRoles(ATTENDANCE_LEAD_ROLES, "approve"),
    grantable: sameRoles(ATTENDANCE_LEAD_ROLES, "approve"),
  },
  attendance_shortfalls: {
    label: "Attendance shortfalls",
    defaults: sameRoles(ATTENDANCE_LEAD_ROLES, "view", "approve"),
    grantable: sameRoles(ATTENDANCE_LEAD_ROLES, "view", "approve"),
  },
  accounting: {
    label: "Accounting export",
    defaults: {
      export: ACCOUNTING_EXPORT_ROLES,
    },
  },
} as const satisfies Record<string, ModuleDefinition>;

export type PermissionModule = keyof typeof PERMISSION_MODULES;

export const PERMISSION_MODULE_KEYS = Object.keys(PERMISSION_MODULES) as PermissionModule[];

export function isPermissionModule(value: unknown): value is PermissionModule {
  return typeof value === "string" && Object.hasOwn(PERMISSION_MODULES, value);
}

export function isPermissionAction(value: unknown): value is PermissionAction {
  return typeof value === "string" && (PERMISSION_ACTIONS as readonly string[]).includes(value);
}

export function isPermissionEffect(value: unknown): value is PermissionEffect {
  return typeof value === "string" && (PERMISSION_EFFECTS as readonly string[]).includes(value);
}

export function permissionModuleLabel(module: PermissionModule): string {
  return PERMISSION_MODULES[module].label;
}

/** The actions of a module that routes enforce, in `PERMISSION_ACTIONS` order. */
export function permissionActionsOf(module: PermissionModule): PermissionAction[] {
  const defaults: Partial<Record<PermissionAction, readonly Role[]>> = PERMISSION_MODULES[module].defaults;
  return PERMISSION_ACTIONS.filter((action) => defaults[action] !== undefined);
}

/** Whether `module` has a route that enforces `action`. */
export function isEnforcedPermission(module: PermissionModule, action: PermissionAction): boolean {
  return permissionActionsOf(module).includes(action);
}

/** The roles that hold the action with no override. */
export function defaultPermissionRoles(module: PermissionModule, action: PermissionAction): readonly Role[] {
  const defaults: Partial<Record<PermissionAction, readonly Role[]>> = PERMISSION_MODULES[module].defaults;
  return defaults[action] ?? [];
}

/** Whether a GRANT of `action` can ever work for `role` (see `ModuleDefinition.grantable`). */
export function isGrantablePermission(role: Role, module: PermissionModule, action: PermissionAction): boolean {
  const definition: ModuleDefinition = PERMISSION_MODULES[module];
  const roles = definition.grantable?.[action];
  return roles === undefined || roles.some((r) => r === role);
}

/** What a role holds with no override. */
export function defaultPermission(role: Role, module: PermissionModule, action: PermissionAction): boolean {
  return defaultPermissionRoles(module, action).some((r) => r === role);
}

/**
 * The one rule. The Owner always holds everything (an override on the Owner is refused). Otherwise a person's own
 * override beats their role's override, which beats the default.
 */
export function resolvePermission(input: {
  role: Role;
  module: PermissionModule;
  action: PermissionAction;
  roleEffect?: PermissionEffect | null;
  userEffect?: PermissionEffect | null;
}): boolean {
  if (input.role === "BOSS") return true;
  const effect = input.userEffect ?? input.roleEffect ?? null;
  if (effect === "GRANT") return true;
  if (effect === "DENY") return false;
  return defaultPermission(input.role, input.module, input.action);
}

/** Roles an override may target: everyone but the Owner, who always holds everything. */
export const PERMISSION_TARGET_ROLES = ["MANAGER", "TL", "RECRUITER", "ACCOUNTS"] as const satisfies readonly Role[];
