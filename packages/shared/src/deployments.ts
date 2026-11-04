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
