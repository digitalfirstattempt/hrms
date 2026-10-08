/** Requirement (job opening) status. The API's Prisma enum `RequirementStatus` uses this list. */
export const REQUIREMENT_STATUSES = ["OPEN", "ON_HOLD", "CLOSED"] as const;
export type RequirementStatus = (typeof REQUIREMENT_STATUSES)[number];

export const REQUIREMENT_STATUS_LABEL: Record<RequirementStatus, string> = {
  OPEN: "Open",
  ON_HOLD: "On hold",
  CLOSED: "Closed",
};
