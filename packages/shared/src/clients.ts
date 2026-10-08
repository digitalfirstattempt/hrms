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
