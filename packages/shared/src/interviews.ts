/** Interview status. The API's Prisma enum `InterviewStatus` uses this list. */
export const INTERVIEW_STATUSES = ["SCHEDULED", "COMPLETED", "NO_SHOW", "CANCELLED"] as const;
export type InterviewStatus = (typeof INTERVIEW_STATUSES)[number];

export const INTERVIEW_STATUS_LABEL: Record<InterviewStatus, string> = {
  SCHEDULED: "Scheduled",
  COMPLETED: "Completed",
  NO_SHOW: "No show",
  CANCELLED: "Cancelled",
};

/** Minutes before a scheduled interview that its recruiter and Team Lead get the in-app reminder (T-770, D-102). */
export const INTERVIEW_REMINDER_LEAD_MINUTES = 30;
