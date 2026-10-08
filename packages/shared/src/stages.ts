/** Candidate pipeline stages, in order. The API's Prisma enum and the web StageBadge both use this list. */
export const STAGES = [
  "INTERESTED",
  "CV_SUBMITTED",
  "SCREENING",
  "INTERVIEW_SCHEDULED",
  "INTERVIEW_COMPLETED",
  "SELECTED",
  "JOINED",
  "DROPPED",
] as const;
export type Stage = (typeof STAGES)[number];

export const STAGE_LABEL: Record<Stage, string> = {
  INTERESTED: "Interested",
  CV_SUBMITTED: "CV submitted",
  SCREENING: "Screening",
  INTERVIEW_SCHEDULED: "Interview scheduled",
  INTERVIEW_COMPLETED: "Interview completed",
  SELECTED: "Selected",
  JOINED: "Joined",
  DROPPED: "Dropped",
};
