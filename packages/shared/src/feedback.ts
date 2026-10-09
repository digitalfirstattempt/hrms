/**
 * Review status of a daily feedback (T-404). Not stored: the API derives it from `reviewedAt`
 * and filters the list by it (`GET /feedback?status=`).
 */
export const FEEDBACK_STATUSES = ["PENDING", "REVIEWED"] as const;
export type FeedbackStatus = (typeof FEEDBACK_STATUSES)[number];

export const FEEDBACK_STATUS_LABEL: Record<FeedbackStatus, string> = {
  PENDING: "Waiting for review",
  REVIEWED: "Reviewed",
};
