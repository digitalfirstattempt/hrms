/** Client (hiring company) status. The API's Prisma enum `ClientStatus` uses this list. */
export const CLIENT_STATUSES = ["ACTIVE", "ON_HOLD", "CLOSED"] as const;
export type ClientStatus = (typeof CLIENT_STATUSES)[number];

export const CLIENT_STATUS_LABEL: Record<ClientStatus, string> = {
  ACTIVE: "Active",
  ON_HOLD: "On hold",
  CLOSED: "Closed",
};

/**
 * When a client's fee is earned (T-201, D-012). The API's Prisma enum `ClientFeeModel` uses
 * this list. The amount is `clients.feePaise`, per joining or per selection.
 */
export const CLIENT_FEE_MODELS = ["PER_JOINING", "PER_SELECTION"] as const;
export type ClientFeeModel = (typeof CLIENT_FEE_MODELS)[number];

export const CLIENT_FEE_MODEL_LABEL: Record<ClientFeeModel, string> = {
  PER_JOINING: "Per joining",
  PER_SELECTION: "Per selection",
};

/**
 * What a client buys from First Attempt (T-892, D-186, F-159). The API's Prisma enum
 * `ClientServiceType` uses this list. `BOTH` is one client with both services; contracts,
 * billing and reports stay separate per service.
 */
export const CLIENT_SERVICE_TYPES = ["RECRUITMENT", "PAYROLL_STAFFING", "BOTH"] as const;
export type ClientServiceType = (typeof CLIENT_SERVICE_TYPES)[number];

export const CLIENT_SERVICE_TYPE_LABEL: Record<ClientServiceType, string> = {
  RECRUITMENT: "Recruitment",
  PAYROLL_STAFFING: "Payroll Staffing",
  BOTH: "Both services",
};

/**
 * What a client contact handles (T-834, D-228, F-101). The API's Prisma enum
 * `ClientContactFunction` uses this list; the order is the escalation matrix order.
 */
export const CLIENT_CONTACT_FUNCTIONS = ["HR", "FINANCE", "OPERATIONS", "OTHER"] as const;
export type ClientContactFunction = (typeof CLIENT_CONTACT_FUNCTIONS)[number];

export const CLIENT_CONTACT_FUNCTION_LABEL: Record<ClientContactFunction, string> = {
  HR: "HR",
  FINANCE: "Finance",
  OPERATIONS: "Operations",
  OTHER: "Other",
};

/** Escalation levels of a contact: 1 is the first call, 3 the last resort (D-228). */
export const CLIENT_CONTACT_ESCALATION_LEVELS = [1, 2, 3] as const;
export type ClientContactEscalationLevel = (typeof CLIENT_CONTACT_ESCALATION_LEVELS)[number];
