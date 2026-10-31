/**
 * Client escalation status (T-784, F-078, D-115). The API's Prisma enum `ClientEscalationStatus`
 * uses this list. An escalation is raised OPEN and ends RESOLVED; it is never reopened.
 */
export const CLIENT_ESCALATION_STATUSES = ["OPEN", "RESOLVED"] as const;
export type ClientEscalationStatus = (typeof CLIENT_ESCALATION_STATUSES)[number];

export const CLIENT_ESCALATION_STATUS_LABEL: Record<ClientEscalationStatus, string> = {
  OPEN: "Open",
  RESOLVED: "Resolved",
};

/** Longest note, when raising and when resolving. The API and the form read this one number. */
export const CLIENT_ESCALATION_NOTE_MAX = 1000;
