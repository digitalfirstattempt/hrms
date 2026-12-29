import type { Stage } from "./stages.js";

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
export const INTERVIEW_DETAILS = ["LOCATION", "INTERVIEWER", "NOTES", "MODE"] as const;
export type InterviewDetail = (typeof INTERVIEW_DETAILS)[number];

export const INTERVIEW_DETAIL_LABEL: Record<InterviewDetail, string> = {
  LOCATION: "Place or link",
  INTERVIEWER: "Interviewer",
  NOTES: "Notes",
  MODE: "Mode",
};

/**
 * How the interview is held (T-2157, Excel FLOW-031), apart from the place or link. Optional on an interview. The API's
 * Prisma enum `InterviewMode` uses this list.
 */
export const INTERVIEW_MODES = ["IN_PERSON", "VIDEO", "PHONE"] as const;
export type InterviewMode = (typeof INTERVIEW_MODES)[number];

export const INTERVIEW_MODE_LABEL: Record<InterviewMode, string> = {
  IN_PERSON: "In person",
  VIDEO: "Video",
  PHONE: "Phone",
};

/**
 * An interview time as the API takes it (T-2157, Excel FLOW-031: the date is required, the time is not): a business day
 * `YYYY-MM-DD` (no time known yet) or an ISO 8601 date-time with a `Z` or an offset.
 */
export const INTERVIEW_TIME_PATTERN = /^\d{4}-\d{2}-\d{2}(T.+(Z|[+-]\d{2}:?\d{2}))?$/;

/** True when an interview time is a day with no time (`YYYY-MM-DD`). */
export function isInterviewDayOnly(value: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(value);
}

export const INTERVIEW_STATUS_LABEL: Record<InterviewStatus, string> = {
  SCHEDULED: "Scheduled",
  COMPLETED: "Completed",
  NO_SHOW: "Not attended",
  CANCELLED: "Cancelled",
};

/**
 * The phases of an interview (T-2470, D-22469, Excel Book1 INTERVIEWS): before attendance (Scheduled, including a
 * rescheduled round, and Not attended) the round stays on the Interviews tab; once attended (Completed) it moves on to
 * the post-interview list. Cancelled rounds are in neither. `GET /interviews?phase=` takes one.
 */
export const INTERVIEW_PHASES = ["PRE_ATTENDANCE", "ATTENDED"] as const;
export type InterviewPhase = (typeof INTERVIEW_PHASES)[number];

/** The interview statuses of each phase. */
export const INTERVIEW_PHASE_STATUSES: Record<InterviewPhase, readonly InterviewStatus[]> = {
  PRE_ATTENDANCE: ["SCHEDULED", "NO_SHOW"],
  ATTENDED: ["COMPLETED"],
};

/**
 * The statuses the Interviews tab shows (T-2470): Scheduled (never moved), Rescheduled (Scheduled and moved at least
 * once, derived from `rescheduleCount`, not stored) and Not attended (No show). They do not overlap, so they add up to
 * the pre-attendance phase.
 */
export const PRE_ATTENDANCE_STATUSES = ["SCHEDULED", "RESCHEDULED", "NO_SHOW"] as const;
export type PreAttendanceStatus = (typeof PRE_ATTENDANCE_STATUSES)[number];

/**
 * The status tabs of Interviews (T-2560, D-22560): the rounds before attendance, then Cancelled, the candidates whose only
 * rounds were cancelled and who can be booked again. Cancelled is outside the pre-attendance phase, so "All" leaves it out.
 * `GET /interviews?preAttendance=` takes one.
 */
export const INTERVIEW_TAB_STATUSES = [...PRE_ATTENDANCE_STATUSES, "CANCELLED"] as const;
export type InterviewTabStatus = (typeof INTERVIEW_TAB_STATUSES)[number];

/** What an interview's status reads as: its status, or Rescheduled for a Scheduled round moved at least once. */
export type InterviewDisplayStatus = InterviewStatus | "RESCHEDULED";

export const INTERVIEW_DISPLAY_STATUS_LABEL: Record<InterviewDisplayStatus, string> = {
  ...INTERVIEW_STATUS_LABEL,
  RESCHEDULED: "Rescheduled",
};

/** Rescheduled for a Scheduled round moved at least once (T-2470); every other round reads as its status. */
export function interviewDisplayStatus(status: InterviewStatus, rescheduleCount: number): InterviewDisplayStatus {
  return status === "SCHEDULED" && rescheduleCount > 0 ? "RESCHEDULED" : status;
}

/**
 * How a non-cancelled interview counts on the dashboard donut (T-776, D-107) and in the Interviews `?outcome=` filter.
 * Scheduled and No show (read Not attended, T-2469) are the interview's status. Completed and Selected split the Completed status by the candidate's
 * stage now: at Selected or Joined it is Selected, at any other stage it is Completed. Cancelled has no outcome. It reads
 * "Candidate selected", since a round's own result is a different fact ("Result: selected", T-2508, D-22508d).
 */
export const INTERVIEW_OUTCOMES = ["SCHEDULED", "COMPLETED", "NO_SHOW", "SELECTED"] as const;
export type InterviewOutcome = (typeof INTERVIEW_OUTCOMES)[number];

export const INTERVIEW_OUTCOME_LABEL: Record<InterviewOutcome, string> = {
  SCHEDULED: "Scheduled",
  COMPLETED: "Completed",
  NO_SHOW: "Not attended",
  SELECTED: "Candidate selected",
};

/** The wording of a count or filter of rounds whose recorded result is Selected, apart from "Candidate selected" (D-22508d). */
export const INTERVIEW_RESULT_SELECTED_LABEL = "Result: selected";

/**
 * What `GET /interviews?outcome=` takes (T-2507): one donut segment, or ALL for every round that was not cancelled, which
 * is the donut's total and the dashboard's Interviews today tile.
 */
export const INTERVIEW_OUTCOME_FILTERS = [...INTERVIEW_OUTCOMES, "ALL"] as const;
export type InterviewOutcomeFilter = (typeof INTERVIEW_OUTCOME_FILTERS)[number];

export const INTERVIEW_OUTCOME_FILTER_LABEL: Record<InterviewOutcomeFilter, string> = {
  ...INTERVIEW_OUTCOME_LABEL,
  ALL: "All except cancelled",
};

/** Today's Interviews list as the dashboard counts it (T-2507): all of it, or one donut segment. */
export function todaysInterviewsHref(outcome: InterviewOutcomeFilter = "ALL"): string {
  return `/interviews?when=TODAY&outcome=${outcome}`;
}

/**
 * The interview tracker's `?result=` filter (T-2332, Excel FLOW-033 and FLOW-034): each recorded interview result, and
 * Pending. Pending is not a stored status: it is a Scheduled interview whose time has passed with no result recorded,
 * of a candidate who neither joined nor was dropped (D-22332).
 */
export const INTERVIEW_RESULT_FILTERS = ["SELECTED", "REJECTED", "NOT_INTERESTED", "HOLD", "PENDING"] as const;
export type InterviewResultFilter = (typeof INTERVIEW_RESULT_FILTERS)[number];

export const INTERVIEW_RESULT_FILTER_LABEL: Record<InterviewResultFilter, string> = {
  SELECTED: "Selected",
  REJECTED: "Rejected",
  NOT_INTERESTED: "Not interested",
  HOLD: "Hold",
  PENDING: "Pending",
};

/** The time choice of the Interviews list (`GET /interviews?when=`). */
export const INTERVIEW_WHEN = ["TODAY", "UPCOMING", "PAST"] as const;
export type InterviewWhen = (typeof INTERVIEW_WHEN)[number];

/** Every `?status=` the Interviews list opens (D-22377): its tabs, an attended round, and each tracker result with Pending. */
export const INTERVIEW_LIST_STATUSES = [...INTERVIEW_TAB_STATUSES, "COMPLETED", ...INTERVIEW_RESULT_FILTERS] as const;
export type InterviewListStatus = (typeof INTERVIEW_LIST_STATUSES)[number];

export type InterviewStatusQuery = {
  status?: InterviewStatus;
  result?: InterviewResultFilter;
  phase?: InterviewPhase;
  preAttendance?: InterviewTabStatus;
  outcome?: InterviewOutcomeFilter;
};

const isTabStatus = (value: InterviewListStatus): value is InterviewTabStatus => (INTERVIEW_TAB_STATUSES as readonly string[]).includes(value);

/**
 * How a `?status=` reads `GET /interviews` (T-2470), for the web's list and the API's tab counts alike (T-2377a), so a
 * count is always its list's total. "All" (`undefined`) and every tab are rounds before attendance
 * (`phase=PRE_ATTENDANCE`), a tab adds `preAttendance` (Cancelled without the phase, which has no cancelled round,
 * T-2560); Pending is a Scheduled round, so it keeps the phase. A value off the tabs (a KPI card's Selected, an older
 * link's Completed) reads its own status or result without the phase, so its card's count and the list agree (D-22462).
 * "All" of Today is every round not cancelled, attended ones included (`outcome=ALL`), so the list, its tab, the Today
 * card and the dashboard tile are one number (T-2508, D-22508d). A dashboard `?outcome=` counts attended rounds too, so
 * "All" under one has no phase either and lists exactly the rounds the dashboard counted (T-2507).
 */
export function interviewStatusQuery(status: InterviewListStatus | undefined, when?: InterviewWhen, outcome?: InterviewOutcomeFilter): InterviewStatusQuery {
  if (status === undefined) {
    if (outcome) return { outcome };
    return when === "TODAY" ? { outcome: "ALL" } : { phase: "PRE_ATTENDANCE" };
  }
  if (status === "CANCELLED") return { preAttendance: status };
  if (isTabStatus(status)) return { phase: "PRE_ATTENDANCE", preAttendance: status };
  if (status === "PENDING") return { phase: "PRE_ATTENDANCE", result: status };
  return status === "COMPLETED" ? { status } : { result: status };
}

/**
 * The stages with no interview result left to wait for (T-2507, D-22332): the candidate joined or was dropped, so a round
 * nobody marked is not Pending. The API's `pendingInterviewWhere` reads this list too.
 */
export const INTERVIEW_DECIDED_STAGES = ["JOINED", "DROPPED"] as const satisfies readonly Stage[];

/**
 * True when a Scheduled interview's time has passed with no result recorded and the candidate neither joined nor was
 * dropped: the explicit Pending state (T-2332, T-2507).
 */
export function isInterviewPending(
  status: InterviewStatus,
  scheduledAt: Date | string,
  result: string | null,
  stage: Stage,
  now: Date = new Date(),
  timeSet = true,
): boolean {
  return isUnmarked(status, scheduledAt, result, now, timeSet) && !isDecided(stage);
}

/**
 * True when a Scheduled interview's time has passed with no result recorded and nobody waits for one, because the
 * candidate has joined or was dropped (T-2508, D-22508d). It reads "Not recorded", never "Scheduled".
 */
export function isInterviewNotRecorded(
  status: InterviewStatus,
  scheduledAt: Date | string,
  result: string | null,
  stage: Stage,
  now: Date = new Date(),
  timeSet = true,
): boolean {
  return isUnmarked(status, scheduledAt, result, now, timeSet) && isDecided(stage);
}

function isDecided(stage: Stage): boolean {
  return INTERVIEW_DECIDED_STAGES.some((s) => s === stage);
}

/** Scheduled, past and with no result. A day-only interview (no time known) is past once its whole India day is. */
function isUnmarked(status: InterviewStatus, scheduledAt: Date | string, result: string | null, now: Date, timeSet: boolean): boolean {
  const end = new Date(scheduledAt).getTime() + (timeSet ? 0 : 24 * 3600 * 1000);
  return status === "SCHEDULED" && result === null && end < now.getTime();
}
