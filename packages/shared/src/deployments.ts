import { MANAGEMENT_ROLES, type Role } from "./roles.js";

/**
 * Deployed employee mapping (T-897, F-164, D-270). The API's Prisma enum `DeploymentStatus` uses this
 * list. A deployment starts ACTIVE (or ON_HOLD), moves between the two, and ends ENDED for good.
 */
export const DEPLOYMENT_STATUSES = ["ACTIVE", "ON_HOLD", "ENDED"] as const;
export type DeploymentStatus = (typeof DEPLOYMENT_STATUSES)[number];

export const DEPLOYMENT_STATUS_LABEL: Record<DeploymentStatus, string> = {
  ACTIVE: "Active",
  ON_HOLD: "On hold",
  ENDED: "Ended",
};

/** Longest site, branch and department name. The API and the form read this one number. */
export const DEPLOYMENT_PLACE_MAX = 120;

/** Longest free-text note on a deployment. */
export const DEPLOYMENT_NOTE_MAX = 500;

/** Roles that read deployments: the Owner, Managers (their clients) and Accounts. The API enforces it. */
export const DEPLOYMENT_READ_ROLES = ["BOSS", "MANAGER", "ACCOUNTS"] as const satisfies readonly Role[];

/** Roles that add and change deployments: the Owner and Managers. Accounts reads only. */
export const DEPLOYMENT_WRITE_ROLES = MANAGEMENT_ROLES;

export const canReadDeployments = (role: Role) => (DEPLOYMENT_READ_ROLES as readonly Role[]).includes(role);
export const canWriteDeployments = (role: Role) => (DEPLOYMENT_WRITE_ROLES as readonly Role[]).includes(role);

/**
 * Lifecycle events of a deployment (T-904, F-171, D-354). The API's Prisma enum `DeploymentEventKind` uses this list.
 * A transfer writes TRANSFER_OUT on the old deployment and TRANSFER_IN on the new one.
 */
export const DEPLOYMENT_EVENT_KINDS = [
  "JOINING_CONFIRMED",
  "TRANSFER_OUT",
  "TRANSFER_IN",
  "EXIT",
  "SETTLEMENT_RECALCULATED",
  "SETTLEMENT_APPROVED",
] as const;
export type DeploymentEventKind = (typeof DEPLOYMENT_EVENT_KINDS)[number];

export const DEPLOYMENT_EVENT_LABEL: Record<DeploymentEventKind, string> = {
  JOINING_CONFIRMED: "Joining confirmed",
  TRANSFER_OUT: "Transferred out",
  TRANSFER_IN: "Transferred in",
  EXIT: "Exit",
  SETTLEMENT_RECALCULATED: "Settlement recalculated",
  SETTLEMENT_APPROVED: "Settlement approved",
};

/** A settlement is a draft until approved. Approving records the decision; it never pays (D-355). */
export const SETTLEMENT_STATUSES = ["DRAFT", "APPROVED"] as const;
export type SettlementStatus = (typeof SETTLEMENT_STATUSES)[number];

export const SETTLEMENT_STATUS_LABEL: Record<SettlementStatus, string> = {
  DRAFT: "Draft",
  APPROVED: "Approved",
};

/** Longest reason on a transfer or an exit. */
export const DEPLOYMENT_REASON_MAX = 300;

/** Roles that read and approve a final settlement: it holds salary figures, so Owner and Accounts only (D-355). */
export const SETTLEMENT_ROLES = ["BOSS", "ACCOUNTS"] as const satisfies readonly Role[];
export const canSeeSettlement = (role: Role) => (SETTLEMENT_ROLES as readonly Role[]).includes(role);
