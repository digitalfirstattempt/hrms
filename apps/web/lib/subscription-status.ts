import type { SubscriptionStatus } from "@fa/shared";
import type { Tone } from "@/components/patterns/status-badge";

/** The colour of a subscription's status, the same on every screen (T-2508): the words are `SUBSCRIPTION_STATUS_LABEL`. */
export const SUBSCRIPTION_STATUS_TONE: Record<SubscriptionStatus, Tone> = { TRIALING: "info", ACTIVE: "success", CANCELLED: "neutral", EXPIRED: "danger" };
