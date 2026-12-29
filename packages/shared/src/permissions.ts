import { LEADERSHIP_TL_ACCOUNTS, MANAGEMENT_ROLES, RECRUITING_ROLES, SCHEDULING_ROLES, type Role } from "./roles.js";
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
import { ANNOUNCING_ROLES } from "./announcements.js";
import { BILLING_DISPUTE_DECIDE_ROLES, BILLING_DISPUTE_READ_ROLES, BILLING_DISPUTE_WRITE_ROLES } from "./billing-disputes.js";
import { CANDIDATE_MERGE_ROLES } from "./candidate-merge.js";
import { CLIENT_AGREEMENT_READ_ROLES, CLIENT_AGREEMENT_WRITE_ROLES } from "./client-agreements.js";
import { RENEWAL_READ_ROLES, RENEWAL_WRITE_ROLES } from "./client-renewals.js";
import { CLIENT_COMMERCIAL_READ_ROLES, CLIENT_SUBMISSION_FIELD_ROLES } from "./clients.js";
import { COLLECTION_READ_ROLES, COLLECTION_RESOLVE_ROLES, COLLECTION_WRITE_ROLES } from "./collections.js";
import { DEPOSIT_READ_ROLES, DEPOSIT_WRITE_ROLES } from "./deposits.js";
import { FEE_REVISION_DECIDE_ROLES, FEE_REVISION_READ_ROLES, FEE_REVISION_REQUEST_ROLES } from "./fee-revisions.js";
import { INCENTIVE_APPROVE_ROLES, INCENTIVE_PAY_ROLES, INCENTIVE_READ_ROLES, INCENTIVE_RULE_ROLES } from "./incentives.js";
import { INVOICE_DRAFT_DECIDE_ROLES, INVOICE_DRAFT_READ_ROLES, INVOICE_DRAFT_WRITE_ROLES } from "./invoice-drafts.js";
import { INVOICE_NOTE_READ_ROLES, INVOICE_NOTE_WRITE_ROLES } from "./invoice-notes.js";
import { EMPLOYER_CONTRIBUTION_READ_ROLES } from "./payroll.js";
import { REWARD_WRITE_ROLES, TARGET_WRITE_ROLES } from "./performance.js";
import { POLICY_MANAGING_ROLES } from "./policies.js";
import { PRESCREEN_WRITE_ROLES } from "./prescreening.js";
import { REENGAGE_ROLES } from "./reengagement.js";
import { REPLACEMENT_CASE_READ_ROLES, REPLACEMENT_CASE_WRITE_ROLES } from "./replacement-cases.js";
import { TIMESHEET_READ_ROLES, TIMESHEET_WRITE_ROLES } from "./timesheets.js";
import { VENDOR_BROADCAST_ROLES } from "./vendor-broadcasts.js";
import { VENDOR_DOC_REQUEST_READ_ROLES, VENDOR_DOC_REQUEST_WRITE_ROLES } from "./vendor-document-requests.js";
import { VENDOR_LIABILITY_DECIDE_ROLES, VENDOR_LIABILITY_RECORD_ROLES } from "./vendor-liability.js";
import { VENDOR_ONBOARDING_READ_ROLES } from "./vendor-onboarding.js";
import { VENDOR_REGISTRATION_ROLES } from "./vendor-registration.js";
import { VENDOR_TICKET_ROLES } from "./vendor-tickets.js";
import { VENDOR_VISIBILITY_ROLES } from "./vendor-visibility.js";
import { WRITE_OFF_DECIDE_ROLES, WRITE_OFF_READ_ROLES, WRITE_OFF_REQUEST_ROLES } from "./write-offs.js";
import { VENDOR_PAYOUT_APPROVE_ROLES, VENDOR_PAYOUT_HOLD_ROLES, VENDOR_PAYOUT_READ_ROLES, VENDOR_PAYOUT_WRITE_ROLES, VENDOR_WRITE_ROLES } from "./vendors.js";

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

/** A module whose GRANT never reaches a role outside its defaults (T-2135, D-22135): the builder only blocks, or gives back over a role's block. */
function closed<D extends Partial<Record<PermissionAction, readonly Role[]>>>(
  label: string,
  defaults: D,
): { label: string; defaults: D; grantable: D } {
  return { label, defaults, grantable: defaults };
}

/** Who reads a client's money records and staffing extras: Owner, Manager, Accounts. */
const CLIENT_MONEY_READ_ROLES = ["BOSS", "MANAGER", "ACCOUNTS"] as const satisfies readonly Role[];
/**
 * Asks someone above to decide, so the Owner never does it: the routes refused the Owner before T-2135 and still do
 * (`resolvePermission` answers the Owner from the defaults).
 */
const BILLING_RULE_REQUEST_ROLES = ["MANAGER"] as const satisfies readonly Role[];
const STAGE_REQUEST_ROLES = ["MANAGER", "TL", "RECRUITER"] as const satisfies readonly Role[];
const FEEDBACK_GIVER_ROLES = ["RECRUITER"] as const satisfies readonly Role[];
/** Who takes a vendor cover off: whoever sets it, and the Recruiter it is on. */
const VENDOR_COVER_CANCEL_ROLES = [...MANAGEMENT_ROLES, "RECRUITER"] as const satisfies readonly Role[];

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
  // T-2071 part C (T-2135, D-22135): the same rule for the rest of the controllers named in the task. Owner-only routes
  // stay `@Roles('BOSS')` (nothing to switch), a person's own records stay open; both are listed in
  // `docs/guides/api/permissions-notes.md`.
  client_contacts: closed("Client contacts", {
    ...sameRoles(LEADERSHIP_TL_ACCOUNTS, "view"),
    ...sameRoles(MANAGEMENT_ROLES, "create", "edit", "delete"),
  }),
  client_agreements: closed("Client agreements and renewals", {
    ...sameRoles(CLIENT_AGREEMENT_READ_ROLES, "view"),
    ...sameRoles(CLIENT_AGREEMENT_WRITE_ROLES, "create", "edit", "delete"),
  }),
  client_documents: closed("Client documents and GST certificates", {
    ...sameRoles(LEADERSHIP_TL_ACCOUNTS, "view"),
    ...sameRoles(MANAGEMENT_ROLES, "create", "delete"),
  }),
  client_commercial: closed("Client commercial terms", sameRoles(CLIENT_COMMERCIAL_READ_ROLES, "view")),
  client_billing_rules: closed("Client minimum billing and site billing", {
    ...sameRoles(CLIENT_MONEY_READ_ROLES, "view"),
    ...sameRoles(BILLING_RULE_REQUEST_ROLES, "create"),
  }),
  client_fee_revisions: closed("Client fee changes", {
    ...sameRoles(FEE_REVISION_READ_ROLES, "view"),
    ...sameRoles(FEE_REVISION_REQUEST_ROLES, "create"),
    ...sameRoles(FEE_REVISION_DECIDE_ROLES, "approve"),
  }),
  client_rate_escalations: closed("Client yearly rate increases", {
    ...sameRoles(RENEWAL_READ_ROLES, "view"),
    ...sameRoles(RENEWAL_WRITE_ROLES, "create", "edit"),
  }),
  client_escalations: closed("Client escalations", sameRoles(MANAGEMENT_ROLES, "view", "create", "edit")),
  client_covers: closed("Client cover", sameRoles(MANAGEMENT_ROLES, "view", "create", "delete")),
  client_submission_fields: closed(
    "Client submission form fields",
    sameRoles(CLIENT_SUBMISSION_FIELD_ROLES, "view", "create", "edit", "delete"),
  ),
  client_deposits: closed("Client deposits", {
    ...sameRoles(DEPOSIT_READ_ROLES, "view"),
    ...sameRoles(DEPOSIT_WRITE_ROLES, "create", "edit", "delete"),
  }),
  invoice_drafts: closed("Invoice drafts", {
    ...sameRoles(INVOICE_DRAFT_READ_ROLES, "view"),
    ...sameRoles(INVOICE_DRAFT_WRITE_ROLES, "create", "edit"),
    ...sameRoles(INVOICE_DRAFT_DECIDE_ROLES, "approve"),
  }),
  invoice_notes: closed("Credit and debit notes", {
    ...sameRoles(INVOICE_NOTE_READ_ROLES, "view"),
    ...sameRoles(INVOICE_NOTE_WRITE_ROLES, "create", "edit"),
  }),
  staffing_extras: closed("Staffing invoice extras", {
    ...sameRoles(CLIENT_MONEY_READ_ROLES, "view"),
    ...sameRoles(INVOICE_WRITE_ROLES, "create", "edit", "delete", "approve"),
  }),
  receipts: closed("Receipts", {
    ...sameRoles(CLIENT_MONEY_READ_ROLES, "view"),
    ...sameRoles(INVOICE_WRITE_ROLES, "create", "edit", "delete"),
  }),
  collections: closed("Collections", {
    ...sameRoles(COLLECTION_READ_ROLES, "view"),
    ...sameRoles(COLLECTION_WRITE_ROLES, "create", "edit"),
    ...sameRoles(COLLECTION_RESOLVE_ROLES, "approve"),
  }),
  write_offs: closed("Write-offs", {
    ...sameRoles(WRITE_OFF_READ_ROLES, "view"),
    ...sameRoles(WRITE_OFF_REQUEST_ROLES, "create"),
    ...sameRoles(WRITE_OFF_DECIDE_ROLES, "approve"),
  }),
  billing_disputes: closed("Billing disputes", {
    ...sameRoles(BILLING_DISPUTE_READ_ROLES, "view"),
    ...sameRoles(BILLING_DISPUTE_WRITE_ROLES, "create", "edit"),
    ...sameRoles(BILLING_DISPUTE_DECIDE_ROLES, "approve"),
  }),
  vendor_payouts: closed("Vendor payouts", {
    ...sameRoles(VENDOR_PAYOUT_READ_ROLES, "view"),
    ...sameRoles(VENDOR_PAYOUT_WRITE_ROLES, "create", "edit", "delete"),
    ...sameRoles(VENDOR_PAYOUT_APPROVE_ROLES, "approve"),
  }),
  vendor_payout_holds: closed("Vendor payout holds", sameRoles(VENDOR_PAYOUT_HOLD_ROLES, "edit")),
  vendor_recoveries: closed("Recoveries from vendors", {
    ...sameRoles(VENDOR_LIABILITY_RECORD_ROLES, "create", "edit"),
    ...sameRoles(VENDOR_LIABILITY_DECIDE_ROLES, "approve"),
  }),
  vendor_statement: closed("Vendor statement", sameRoles(VENDOR_PAYOUT_READ_ROLES, "view", "export")),
  vendor_documents: closed("Vendor documents", {
    ...sameRoles(VENDOR_DOC_REQUEST_READ_ROLES, "view"),
    ...sameRoles(VENDOR_DOC_REQUEST_WRITE_ROLES, "create", "edit", "delete", "approve"),
  }),
  vendor_agreement_terms: closed("Vendor agreement terms", sameRoles(MANAGEMENT_ROLES, "view")),
  vendor_onboarding: closed("Vendor onboarding", sameRoles(VENDOR_ONBOARDING_READ_ROLES, "view")),
  vendor_registration_links: closed(
    "Vendor registration links",
    sameRoles(VENDOR_REGISTRATION_ROLES, "view", "create", "delete"),
  ),
  vendor_broadcasts: closed("Vendor broadcasts", sameRoles(VENDOR_BROADCAST_ROLES, "view", "create")),
  vendor_tickets: closed("Vendor tickets", sameRoles(VENDOR_TICKET_ROLES, "view", "edit", "approve")),
  vendor_visibility: closed("Which vendors see a job", sameRoles(VENDOR_VISIBILITY_ROLES, "view", "edit")),
  vendor_covers: closed("Vendor cover", {
    ...sameRoles(MANAGEMENT_ROLES, "view", "create"),
    ...sameRoles(VENDOR_COVER_CANCEL_ROLES, "delete"),
  }),
  vendor_recruiters: closed("Vendor recruiters", sameRoles(MANAGEMENT_ROLES, "view", "assign")),
  vendor_logins: closed("Vendor portal logins", sameRoles(MANAGEMENT_ROLES, "view", "edit")),
  timesheets: closed("Timesheets", {
    ...sameRoles(TIMESHEET_READ_ROLES, "view"),
    ...sameRoles(TIMESHEET_WRITE_ROLES, "create", "edit", "approve"),
  }),
  performance: closed("Team performance and targets", sameRoles(TARGET_WRITE_ROLES, "view", "edit")),
  team_targets: closed("Team lead targets", sameRoles(MANAGEMENT_ROLES, "edit")),
  rewards: closed("Rewards", {
    ...sameRoles(RECRUITING_ROLES, "view"),
    ...sameRoles(REWARD_WRITE_ROLES, "create", "delete", "approve"),
  }),
  incentives: closed("Incentives", {
    ...sameRoles(INCENTIVE_READ_ROLES, "view"),
    ...sameRoles(INCENTIVE_APPROVE_ROLES, "edit", "approve"),
  }),
  incentive_forecast: closed("Expected incentives", sameRoles(RECRUITING_ROLES, "view")),
  incentive_payments: closed("Incentive payments", sameRoles(INCENTIVE_PAY_ROLES, "create", "delete")),
  incentive_rules: closed("Incentive rules", sameRoles(INCENTIVE_RULE_ROLES, "view", "create", "edit", "delete")),
  daily_counts: closed("Team daily counts", sameRoles(SCHEDULING_ROLES, "view")),
  meetings: closed("Meetings", {
    ...sameRoles(RECRUITING_ROLES, "view"),
    ...sameRoles(SCHEDULING_ROLES, "create", "edit", "delete"),
  }),
  announcements: closed("Announcements", sameRoles(ANNOUNCING_ROLES, "create", "delete")),
  policies: closed("Policies", sameRoles(POLICY_MANAGING_ROLES, "create", "edit", "delete")),
  policy_records: closed("Policy sign-offs and change history", sameRoles(POLICY_MANAGING_ROLES, "view")),
  payroll_settings: closed("Payroll settings", sameRoles(EMPLOYER_CONTRIBUTION_READ_ROLES, "view")),
  stage_requests: closed("Stage change requests", {
    ...sameRoles(RECRUITING_ROLES, "view"),
    ...sameRoles(STAGE_REQUEST_ROLES, "create"),
    ...sameRoles(SCHEDULING_ROLES, "approve"),
  }),
  replacement_cases: closed("Replacement cases", {
    ...sameRoles(REPLACEMENT_CASE_READ_ROLES, "view"),
    ...sameRoles(REPLACEMENT_CASE_WRITE_ROLES, "create", "edit", "delete"),
  }),
  replacement_reminders: closed("Replacement reminder emails", sameRoles(REPLACEMENT_CASE_READ_ROLES, "create")),
  // No `view`: whoever puts a candidate forward must answer the questions, so a block on reading them would stop that too.
  prescreening: closed("Pre-screening questions", sameRoles(PRESCREEN_WRITE_ROLES, "create", "edit", "delete")),
  rejection_reasons: closed("Rejection reasons", sameRoles(RECRUITING_ROLES, "view")),
  candidate_merge: closed("Merging candidates", sameRoles(CANDIDATE_MERGE_ROLES, "view", "create")),
  reengagement: closed("Candidate re-engagement", sameRoles(REENGAGE_ROLES, "view", "create")),
  feedback: closed("Feedback", {
    ...sameRoles(RECRUITING_ROLES, "view"),
    ...sameRoles(FEEDBACK_GIVER_ROLES, "create"),
    ...sameRoles(SCHEDULING_ROLES, "approve"),
  }),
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
 * The one rule. An override on the Owner is refused, so the Owner has the default: everything, except the few actions
 * that ask someone above to decide (`client_billing_rules`, `stage_requests` and `feedback` create), which were never the Owner's
 * (D-22135). Otherwise a person's own override beats their role's override, which beats the default.
 */
export function resolvePermission(input: {
  role: Role;
  module: PermissionModule;
  action: PermissionAction;
  roleEffect?: PermissionEffect | null;
  userEffect?: PermissionEffect | null;
}): boolean {
  if (input.role === "BOSS") return defaultPermission(input.role, input.module, input.action);
  const effect = input.userEffect ?? input.roleEffect ?? null;
  if (effect === "GRANT") return true;
  if (effect === "DENY") return false;
  return defaultPermission(input.role, input.module, input.action);
}

/** Roles an override may target: everyone but the Owner, who always holds everything. */
export const PERMISSION_TARGET_ROLES = ["MANAGER", "TL", "RECRUITER", "ACCOUNTS"] as const satisfies readonly Role[];
