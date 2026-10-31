/** Interview status. The API's Prisma enum `InterviewStatus` uses this list. */
export const INTERVIEW_STATUSES = ["SCHEDULED", "COMPLETED", "NO_SHOW", "CANCELLED"] as const;
export type InterviewStatus = (typeof INTERVIEW_STATUSES)[number];

export const INTERVIEW_STATUS_LABEL: Record<InterviewStatus, string> = {
  SCHEDULED: "Scheduled",
  COMPLETED: "Completed",
  NO_SHOW: "No show",
  CANCELLED: "Cancelled",
};

/**
 * How a non-cancelled interview counts on the dashboard donut (T-776, D-107) and in the Interviews `?outcome=` filter.
 * Scheduled and No show are the interview's status. Completed and Selected split the Completed status by the candidate's
 * stage now: at Selected or Joined it is Selected, at any other stage it is Completed. Cancelled has no outcome.
 */
export const INTERVIEW_OUTCOMES = ["SCHEDULED", "COMPLETED", "NO_SHOW", "SELECTED"] as const;
export type InterviewOutcome = (typeof INTERVIEW_OUTCOMES)[number];

export const INTERVIEW_OUTCOME_LABEL: Record<InterviewOutcome, string> = {
  SCHEDULED: "Scheduled",
  COMPLETED: "Completed",
  NO_SHOW: "No show",
  SELECTED: "Selected",
};

/** Minutes before a scheduled interview that its recruiter and Team Lead get the in-app reminder (T-770, D-104). */
export const INTERVIEW_REMINDER_LEAD_MINUTES = 30;
