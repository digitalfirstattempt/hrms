/** Client (hiring company) status. The API's Prisma enum `ClientStatus` uses this list. */
export const CLIENT_STATUSES = ["ACTIVE", "ON_HOLD", "CLOSED"] as const;
export type ClientStatus = (typeof CLIENT_STATUSES)[number];

export const CLIENT_STATUS_LABEL: Record<ClientStatus, string> = {
  ACTIVE: "Active",
  ON_HOLD: "On hold",
  CLOSED: "Closed",
};
