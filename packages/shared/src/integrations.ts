import type { Role } from "./roles.js";

/**
 * Outgoing webhook events (T-872, F-139, D-303 to D-305). The only list: the API accepts a subscription to these and
 * nothing else, and the Integrations screen shows these labels. A payload carries ids and the new state only, never a
 * person's name, phone, email or pay, so a receiver reads the details through its own signed-in access if it has any.
 */
export const WEBHOOK_EVENTS = ["candidate.created", "submission.stage_changed", "joining.scheduled", "invoice.issued", "import.completed"] as const;
export type WebhookEvent = (typeof WEBHOOK_EVENTS)[number];

/** `ping` is sent by the Owner's "Send test" only; it is not something an integration subscribes to. */
export const WEBHOOK_PING = "webhook.ping";

export const WEBHOOK_EVENT_LABEL: Record<WebhookEvent, string> = {
  "candidate.created": "Candidate added",
  "submission.stage_changed": "Submission moved to another stage",
  "joining.scheduled": "Joining date scheduled",
  "invoice.issued": "Invoice issued",
  "import.completed": "Bulk import or migration finished",
};

export function isWebhookEvent(value: unknown): value is WebhookEvent {
  return WEBHOOK_EVENTS.some((e) => e === value);
}

/** Who sees and manages integrations: the Owner only. */
export const INTEGRATION_ROLES = ["BOSS"] as const satisfies readonly Role[];

export function canManageIntegrations(role: Role): boolean {
  return INTEGRATION_ROLES.some((r) => r === role);
}

/** Prisma enum `WebhookDeliveryStatus`. PENDING waits for its first or next try, DELIVERED got a 2xx, FAILED used every try. */
export const WEBHOOK_DELIVERY_STATUSES = ["PENDING", "DELIVERED", "FAILED"] as const;
export type WebhookDeliveryStatus = (typeof WEBHOOK_DELIVERY_STATUSES)[number];

export const WEBHOOK_DELIVERY_STATUS_LABEL: Record<WebhookDeliveryStatus, string> = {
  PENDING: "Waiting",
  DELIVERED: "Delivered",
  FAILED: "Failed",
};

/** Prisma enum `IntegrationChangeKind`: one row per step of an integration's life, with who and when. */
export const INTEGRATION_CHANGE_KINDS = ["CREATED", "UPDATED", "SECRET_ROTATED", "PAUSED", "RESUMED", "ARCHIVED"] as const;
export type IntegrationChangeKind = (typeof INTEGRATION_CHANGE_KINDS)[number];

export const INTEGRATION_CHANGE_LABEL: Record<IntegrationChangeKind, string> = {
  CREATED: "Created",
  UPDATED: "Edited",
  SECRET_ROTATED: "Signing secret replaced",
  PAUSED: "Paused",
  RESUMED: "Resumed",
  ARCHIVED: "Archived",
};

/** Tries per delivery (the first plus the retries) and the wait before each retry in minutes: 1, 5, 30, 120. A fifth failure ends it as FAILED. */
export const WEBHOOK_MAX_ATTEMPTS = 5;
export const WEBHOOK_RETRY_MINUTES = [1, 5, 30, 120] as const;
/** Deliveries one integration may have waiting at once; more are dropped (and logged) so a dead receiver cannot grow the queue without end. */
export const WEBHOOK_MAX_PENDING = 500;

export const INTEGRATION_NAME_MAX = 100;
export const INTEGRATION_URL_MAX = 2048;
/** Live (not archived) integrations at most: the list is read whole by the Owner's screen and every event looks each one up. */
export const INTEGRATIONS_MAX = 20;

/** Public API keys (T-1571, D-1100): at most this many live keys per agency, names up to this long. */
export const API_KEYS_MAX = 10;
export const API_KEY_NAME_MAX = 80;
/** Every key starts with this, so a leaked one is easy to spot and revoke. */
export const API_KEY_PREFIX = "fak_";
/** The public API lives under this path (after the global `/api/v1`). A call counts as one `API_CALLS` unit. */
export const PUBLIC_API_PATH = "public";
