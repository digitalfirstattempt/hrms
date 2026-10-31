import type { Role } from "./roles.js";

/**
 * Where a person in a Team Lead's data log stands (T-795, D-TBD, F-038). The API's Prisma enum
 * `DataLogStatus` uses this list.
 */
export const DATA_LOG_STATUSES = ["NEW", "CONTACTED", "INTERESTED", "CALLBACK", "NOT_INTERESTED", "CLOSED"] as const;
export type DataLogStatus = (typeof DATA_LOG_STATUSES)[number];

export const DATA_LOG_STATUS_LABEL: Record<DataLogStatus, string> = {
  NEW: "New",
  CONTACTED: "Contacted",
  INTERESTED: "Interested",
  CALLBACK: "Callback",
  NOT_INTERESTED: "Not interested",
  CLOSED: "Closed",
};

/** Roles that may read data-log rows: the same people as the `leads` NavItem (Owner, Manager, Team Lead). */
export const DATA_LOG_READ_ROLES = ["BOSS", "MANAGER", "TL"] as const satisfies readonly Role[];

/** Roles that may add, edit and archive rows. A row is the Team Lead's own sheet; everyone else above reads it. */
export const DATA_LOG_WRITE_ROLES = ["TL"] as const satisfies readonly Role[];

export function canWriteDataLog(role: Role): boolean {
  return DATA_LOG_WRITE_ROLES.some((r) => r === role);
}

/** Longest remark on a row; the API enforces it and the form states it. */
export const DATA_LOG_REMARK_MAX = 2000;
