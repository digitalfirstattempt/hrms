import { MANAGEMENT_ROLES } from "./roles.js";

/**
 * Live activity feed on the Owner and Manager dashboard (T-792, F-016). Every event is read from a log that already
 * exists, so a kind is a source table, not a new record: a stage move or a first submission (`submission_stage_changes`),
 * a candidate added (`candidates`), an interview scheduled (`interviews`), a joining date set (`joinings`) and an offer
 * letter prepared (`offer_letters`). A new kind adds its entry here and one source in the API's `dashboard/activity.ts`.
 */
export const ACTIVITY_KINDS = [
  "STAGE_MOVED",
  "SUBMISSION_CREATED",
  "CANDIDATE_ADDED",
  "INTERVIEW_SCHEDULED",
  "JOINING_SCHEDULED",
  "OFFER_LETTER_PREPARED",
] as const;
export type ActivityKind = (typeof ACTIVITY_KINDS)[number];

export interface ActivityInfo {
  /** Short name of the kind, shown as a badge ("Interview"). */
  label: string;
  /** What the person did, read between their name and the candidate's ("Deepa scheduled an interview for Deepa"). */
  verb: string;
}

export const ACTIVITY: Record<ActivityKind, ActivityInfo> = {
  STAGE_MOVED: { label: "Stage move", verb: "moved" },
  SUBMISSION_CREATED: { label: "Submission", verb: "submitted" },
  CANDIDATE_ADDED: { label: "New candidate", verb: "added" },
  INTERVIEW_SCHEDULED: { label: "Interview", verb: "scheduled an interview for" },
  JOINING_SCHEDULED: { label: "Joining", verb: "set a joining date for" },
  OFFER_LETTER_PREPARED: { label: "Offer letter", verb: "prepared an offer letter for" },
};

/** Events the feed lists, newest first. */
export const ACTIVITY_FEED_SIZE = 20;

/** How often the dashboard card asks again; there are no websockets (T-792). */
export const ACTIVITY_REFETCH_MS = 30_000;

/** Who sees the feed: the roles that see the agency-wide dashboard. The API's `@Roles` takes the same list. */
export const ACTIVITY_FEED_ROLES = MANAGEMENT_ROLES;
