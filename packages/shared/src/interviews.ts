/** Interview status. The API's Prisma enum `InterviewStatus` uses this list. */
export const INTERVIEW_STATUSES = ["SCHEDULED", "COMPLETED", "NO_SHOW", "CANCELLED"] as const;
export type InterviewStatus = (typeof INTERVIEW_STATUSES)[number];

/** Who asked for a new interview time (T-1751, Excel FLOW-033). The API's Prisma enum `RescheduleSide` uses this list. */
export const RESCHEDULE_SIDES = ["CANDIDATE", "CLIENT"] as const;
export type RescheduleSide = (typeof RESCHEDULE_SIDES)[number];

export const RESCHEDULE_SIDE_LABEL: Record<RescheduleSide, string> = {
  CANDIDATE: "Candidate rescheduled",
  CLIENT: "Client rescheduled",
};

/**
 * The interview tracking details whose edits are kept with before and after (T-1710, Excel FLOW-051): the place or
 * link, the interviewer and the notes. The API's Prisma enum `InterviewDetail` uses this list.
 */
export const INTERVIEW_DETAILS = ["LOCATION", "INTERVIEWER", "NOTES"] as const;
export type InterviewDetail = (typeof INTERVIEW_DETAILS)[number];

export const INTERVIEW_DETAIL_LABEL: Record<InterviewDetail, string> = {
  LOCATION: "Place or link",
  INTERVIEWER: "Interviewer",
  NOTES: "Notes",
};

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
