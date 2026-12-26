import {
  INTERVIEW_DETAILS,
  INTERVIEW_MODES,
  INTERVIEW_RESULTS,
  INTERVIEW_STATUSES,
  POST_INTERVIEW_STATUSES,
  RESCHEDULE_SIDES,
  STAGES,
  type InterviewDetail,
  type InterviewMode,
  type InterviewResult,
  type InterviewStatus,
  type Page,
  type PostInterviewStatus,
  type RescheduleSide,
  type Stage,
} from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';
import {
  LINEUP_BREAKDOWN_BY,
  type LineupBreakdownBy,
} from './list-interviews.query.js';
import {
  SubmissionCandidateSummary,
  SubmissionPerson,
  SubmissionRequirementSummary,
  SubmissionVendorSummary,
} from '../../submissions/dto/submission.response.js';

/** The candidate of an interview row (T-2468): the brief plus the Excel INTERVIEWS sheet's Number and Location. */
export class InterviewCandidateSummary extends SubmissionCandidateSummary {
  /** 10 digits (D-025). */
  @ApiProperty({ example: '9876543210' })
  phone: string;

  @ApiProperty({ type: String, nullable: true })
  currentLocation: string | null;

  /** The vendor that sent the candidate (the Reference column); null for one staff added. */
  @ApiProperty({ type: SubmissionVendorSummary, nullable: true })
  vendor: SubmissionVendorSummary | null;
}

/** The pipeline card the interview is for. */
export class InterviewSubmissionSummary {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ enum: STAGES })
  stage: Stage;

  @ApiProperty({ type: InterviewCandidateSummary })
  candidate: InterviewCandidateSummary;

  @ApiProperty({ type: SubmissionRequirementSummary })
  requirement: SubmissionRequirementSummary;

  /** The recruiter who owns the card (T-2468): the Reference column when no vendor sent the candidate. */
  @ApiProperty({ type: SubmissionPerson })
  owner: SubmissionPerson;

  /** Where the candidate stands after an attended round (T-2469, D-22469); null until a round is attended. */
  @ApiProperty({ enum: POST_INTERVIEW_STATUSES, nullable: true })
  postInterviewStatus: PostInterviewStatus | null;

  /** The reason given with the latest post-interview change (T-2469, Book1 "Reason of status"); null without one. */
  @ApiProperty({ type: String, nullable: true })
  postInterviewNote: string | null;

  /** Who confirms Joined at the client: its onboarding owner, asked for a Not joined drop too (T-2516; as on a submission). */
  @ApiProperty({ type: SubmissionPerson })
  joiningConfirmer: SubmissionPerson;

  /** The caller is that person or the Owner. */
  @ApiProperty()
  confirmsJoined: boolean;

  /** Who is asked when a result selects or drops the candidate: the client's Manager (T-2516, D-22516); null = the Owner. */
  @ApiProperty({ type: SubmissionPerson, nullable: true })
  stageApprover: SubmissionPerson | null;

  /** The caller's selecting or dropping result moves the candidate (the Owner or the client's Manager); else it asks. */
  @ApiProperty()
  decidesStage: boolean;

  /** The joining date when one is set, else null: a drop is then Not joined (D-22240). */
  @ApiProperty({ type: String, format: 'date', nullable: true })
  joiningDate: string | null;

  /** The candidate joined on this job before (a move to Joined is in the log): Dropped back to Joined then asks who decides the joining (T-2541, D-22541). */
  @ApiProperty()
  hasJoined: boolean;
}

/** One interview round, and the body of create and update. */
export class InterviewResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  round: number;

  /** When it is. With `timeSet` false only the day is known and this is the start of that India day (T-2157). */
  @ApiProperty({ type: String, format: 'date-time' })
  scheduledAt: string;

  /** False when only the date was given (T-2157, FLOW-031): show the day, not a time. */
  @ApiProperty()
  timeSet: boolean;

  @ApiProperty({ enum: INTERVIEW_STATUSES })
  status: InterviewStatus;

  @ApiProperty({ type: String, nullable: true })
  location: string | null;

  /** In person, video or phone (T-2157); null = not recorded. */
  @ApiProperty({ enum: INTERVIEW_MODES, nullable: true })
  mode: InterviewMode | null;

  @ApiProperty({ type: String, nullable: true })
  interviewerName: string | null;

  @ApiProperty({ type: String, nullable: true })
  notes: string | null;

  /** Times this interview was moved to another time (T-1648): 0 is a fresh line-up. */
  @ApiProperty()
  rescheduleCount: number;

  /** The first time it was scheduled, never overwritten by a reschedule (T-1723). ISO 8601. */
  @ApiProperty()
  originalScheduledAt: string;

  /** Whether `originalScheduledAt` had a time when first booked (T-2241b, D-22241b); false = only the day. */
  @ApiProperty()
  originalTimeSet: boolean;

  /** Who asked for the latest move (T-1751): Candidate or Client rescheduled. Null until moved. */
  @ApiProperty({ enum: RESCHEDULE_SIDES, nullable: true })
  rescheduleSide: RescheduleSide | null;

  /** The result recorded for the round (T-2059); null until one is, and once the status leaves Completed. */
  @ApiProperty({ enum: INTERVIEW_RESULTS, nullable: true })
  result: InterviewResult | null;

  /** Scheduled, the time has passed and no result is recorded: the explicit Pending state (T-2332, D-22332). */
  @ApiProperty()
  pending: boolean;

  /** Scheduled, the time has passed and no result is recorded, but the candidate joined or was dropped, so none is waited for (T-2508). */
  @ApiProperty()
  notRecorded: boolean;

  /**
   * The caller may fill the candidate's client form (T-2509): the client asks questions, the candidate is not dropped and
   * the submission is in the caller's write scope, the rule of `PATCH /submissions/:id/client-answers`.
   */
  @ApiProperty()
  canFillClientForm: boolean;

  @ApiProperty({ type: InterviewSubmissionSummary })
  submission: InterviewSubmissionSummary;

  /** The note of the latest change row (T-2468, Excel "Reason of status"); null when it has none. */
  @ApiProperty({ type: String, nullable: true })
  lastNote: string | null;

  @ApiProperty({ type: SubmissionPerson })
  createdBy: SubmissionPerson;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: string;
}

/**
 * The line-up counts of the range of equal length just before the asked one (T-2462): `from` to `to` are those India
 * days, both included.
 */
export class InterviewLineupPrevious {
  @ApiProperty({ example: '2026-11-30' })
  from: string;

  @ApiProperty({ example: '2026-12-06' })
  to: string;

  @ApiProperty({ type: 'integer' })
  fresh: number;

  @ApiProperty({ type: 'integer' })
  rescheduled: number;

  @ApiProperty({ type: 'integer' })
  total: number;

  @ApiProperty({ type: 'integer' })
  selected: number;

  @ApiProperty({ type: 'integer' })
  noShow: number;
}

/**
 * The line-up report (T-1648): fresh and rescheduled line-ups; total is their sum. `selected` (result Selected) and
 * `noShow` (status No show) are the list's counts under the same filters (T-2462). `previous` is the range before,
 * only when both `from` and `to` are asked and no `when`.
 */
export class InterviewLineupResponse {
  @ApiProperty()
  fresh: number;

  @ApiProperty()
  rescheduled: number;

  @ApiProperty()
  total: number;

  @ApiProperty({ type: 'integer' })
  selected: number;

  @ApiProperty({ type: 'integer' })
  noShow: number;

  @ApiProperty({ type: InterviewLineupPrevious, nullable: true })
  previous: InterviewLineupPrevious | null;
}

export class InterviewPage implements Page<InterviewResponse> {
  @ApiProperty({ type: [InterviewResponse] })
  items: InterviewResponse[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;
}

/** One row of an interview's change log: who changed its time, status or tracking details, from what to what, and why. */
export class InterviewChangeResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  /** Null on the first row, when the interview was scheduled. */
  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  fromScheduledAt: string | null;

  @ApiProperty({ type: String, format: 'date-time' })
  toScheduledAt: string;

  /** Whether the time was set before this change (T-2241); false = only the day, `fromScheduledAt` is its start. Read only when `fromScheduledAt` is set. */
  @ApiProperty()
  fromTimeSet: boolean;

  /** Whether the time was set after this change (T-2241); false = only the day, `toScheduledAt` is its start. */
  @ApiProperty()
  toTimeSet: boolean;

  @ApiProperty({ enum: INTERVIEW_STATUSES, nullable: true })
  fromStatus: InterviewStatus | null;

  @ApiProperty({ enum: INTERVIEW_STATUSES })
  toStatus: InterviewStatus;

  @ApiProperty({ type: String, nullable: true })
  note: string | null;

  /** Who asked, on a move to another time (T-1751); null on other rows. */
  @ApiProperty({ enum: RESCHEDULE_SIDES, nullable: true })
  rescheduleSide: RescheduleSide | null;

  /** The result this row recorded (T-2059); null on other rows. */
  @ApiProperty({ enum: INTERVIEW_RESULTS, nullable: true })
  result: InterviewResult | null;

  /** The tracking details this row edited (T-1710), each with its before and after below; empty when only the time or status changed. */
  @ApiProperty({ enum: INTERVIEW_DETAILS, isArray: true })
  changedDetails: InterviewDetail[];

  /** Before and after of the place or link; null both when not edited, or a cleared or newly set value. */
  @ApiProperty({ type: String, nullable: true })
  fromLocation: string | null;

  @ApiProperty({ type: String, nullable: true })
  toLocation: string | null;

  @ApiProperty({ type: String, nullable: true })
  fromInterviewerName: string | null;

  @ApiProperty({ type: String, nullable: true })
  toInterviewerName: string | null;

  @ApiProperty({ type: String, nullable: true })
  fromNotes: string | null;

  @ApiProperty({ type: String, nullable: true })
  toNotes: string | null;

  /** Before and after of the mode (T-2157); null both when not edited. */
  @ApiProperty({ enum: INTERVIEW_MODES, nullable: true })
  fromMode: InterviewMode | null;

  @ApiProperty({ enum: INTERVIEW_MODES, nullable: true })
  toMode: InterviewMode | null;

  @ApiProperty({ type: SubmissionPerson })
  changedBy: SubmissionPerson;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: string;
}

export class InterviewChangePage implements Page<InterviewChangeResponse> {
  @ApiProperty({ type: [InterviewChangeResponse] })
  items: InterviewChangeResponse[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;
}

/**
 * One row of the line-up breakdown (T-1752): a recruiter, client or job and its counts. For the day
 * and week report (T-2060) `id` and `label` are the India day or the week's Monday, `YYYY-MM-DD`.
 */
export class InterviewLineupBreakdownRow {
  /** The recruiter, client or job id, or the `YYYY-MM-DD` day or Monday. */
  @ApiProperty()
  id: string;

  @ApiProperty()
  label: string;

  @ApiProperty()
  fresh: number;

  @ApiProperty()
  rescheduled: number;

  @ApiProperty()
  total: number;
}

/** The line-up counts grouped by recruiter, client or job; the rows add up to the flat counts. */
export class InterviewLineupBreakdownResponse {
  @ApiProperty({ enum: LINEUP_BREAKDOWN_BY })
  by: LineupBreakdownBy;

  @ApiProperty({ type: [InterviewLineupBreakdownRow] })
  items: InterviewLineupBreakdownRow[];

  @ApiProperty()
  fresh: number;

  @ApiProperty()
  rescheduled: number;

  @ApiProperty()
  total: number;
}
