import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  APP_SETTINGS,
  INTERVIEW_LIST_STATUSES,
  INTERVIEW_PHASE_STATUSES,
  INTERVIEW_RESULT_LABEL,
  INTERVIEW_RESULT_MOVE,
  INTERVIEW_RESULT_POST_STATUS,
  INTERVIEW_STATUS_LABEL,
  LINEUP_STATUS_SETS,
  NO_SHOW_DROPS_FROM,
  NO_SHOW_MOVE,
  SUBMISSION_STATUS_LABEL,
  completedRoundPostStatus,
  interviewResultNeedsReason,
  interviewStatusQuery,
  isInterviewNotRecorded,
  isInterviewPending,
  type InterviewDetail,
  type InterviewListStatus,
  type InterviewMode,
  type InterviewPhase,
  type InterviewResult,
  type InterviewStatus,
  type InterviewTabStatus,
  type PostInterviewStatus,
  type Stage,
  type SubmissionStatus,
} from '@fa/shared';
import { AppSettingsService } from '../app-settings/app-settings.service.js';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import {
  interviewScope,
  interviewWriteScope,
  submissionWriteScope,
} from '../common/data-scope.js';
import {
  addDays,
  daysBetween,
  fromDbDate,
  indiaDay,
  indiaDayRange,
  indiaDayStart,
} from '../common/date-only.js';
import {
  JOINING_CONFIRMER_CLIENT,
  ONBOARDING_CLIENT,
  approvalFor,
  confirmsJoined,
  decidesStage,
  joiningConfirmerOf,
  stageApproverOf,
} from '../clients/onboarding-owner.js';
import { READ_TRANSACTION } from '../common/transaction-options.js';
import { weekStartOf } from '../dashboard/periods.js';
import {
  ATTENDED_LATER,
  STANDING_ROUND,
  interviewOutcomeWhere,
  interviewResultFilterWhere,
} from '../common/interview-outcome.js';
import {
  LIVE_SUBMISSION,
  SUBMISSION_BRIEF_SELECT,
  submissionSearch,
} from '../common/live-submission.js';
import { pageArgs, type PaginationQuery } from '../common/pagination.query.js';
import { JOINED_MOVES } from '../common/joined-joining.js';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { SelectedConfirmationService } from '../mail/selected-confirmation.service.js';
import { assertMoveAllowed } from '../pipeline-config/pipeline-rules.js';
import {
  assertOutcomeDecider,
  changeStage,
} from '../submissions/change-stage.js';
import { advanceStage } from '../submissions/stage-move.js';
import {
  latestPostInterviewNotes,
  postInterviewStatusWhere,
  roundOutcomeNote,
  setPostInterviewStatus,
  takeBackOutcome,
  undoRoundOutcome,
} from '../submissions/post-interview-status.js';
import { LINEUP_ROW } from '../submissions/lineups.js';
import { NO_SUBMISSION } from '../submissions/submission-messages.js';
import {
  CANCELLED_BY_SELECTION,
  cancelComingRounds,
} from './cancel-coming-rounds.js';
import {
  DROPPED,
  interviewStartWhere,
  interviewTime,
  scheduleRound,
  type StartBound,
} from './schedule-round.js';
import { isUniqueViolation } from '../common/prisma-errors.js';
import {
  ALREADY_PENDING,
  raiseStageRequest,
} from '../stage-requests/raise-stage-request.js';

import { CLIENT_FORM_DETAIL_MISSING } from '../submissions/client-tracker.js';
import {
  cancelRoundRequest,
  droppedByNoShow,
  resultMoveOf,
  takenBackLabel,
} from './no-show-return.js';

export { DROPPED, nextRound, roundTaken } from './schedule-round.js';
import {
  MAX_ROUND,
  type CreateInterviewDto,
} from './dto/create-interview.dto.js';
import type { InterviewCountsResponse } from './dto/interview-counts.response.js';
import type {
  LineupBreakdownBy,
  LineupBreakdownQuery,
  InterviewCountsQuery,
  ListInterviewsQuery,
} from './dto/list-interviews.query.js';
import type {
  InterviewChangePage,
  InterviewLineupBreakdownResponse,
  InterviewLineupBreakdownRow,
  InterviewLineupResponse,
  InterviewPage,
  InterviewResponse,
} from './dto/interview.response.js';
import type { UpdateInterviewDto } from './dto/update-interview.dto.js';
import {
  notifyInterviewResult,
  notifyInterviewScheduled,
} from '../submissions/activity-notices.js';

type Caller = Pick<SessionUser, 'id' | 'role' | 'agencyId'>;
/** Where a result takes the candidate: moved now, or asked for through a stage-change request (T-2128). */
type ResultMove = {
  kind: 'MOVE' | 'ASK';
  candidateName: string;
  submissionId: string;
  from: Stage;
  to: Stage;
  status: SubmissionStatus | null;
  note: string;
};
/** The person recording a result, who may raise a stage-change request (T-2128). */
type Actor = Caller & Pick<SessionUser, 'name' | 'reportsToId'>;

const NOT_FOUND = 'This interview was not found.';
export const DROPPED_UPDATE =
  'This candidate is dropped, so this interview cannot be rescheduled or set to scheduled or completed. You can still cancel it or mark a no show. To rebook a missed round, first move the candidate back to Interview scheduled.';
/** A rebooked No show whose candidate is already back on the same job through a newer submission (T-2509). */
export const ALREADY_BACK =
  'This candidate is already in the pipeline for this requirement again. Schedule the interview there.';
export const COMPLETED_FIRST =
  'A completed interview cannot be moved to another time. Set it back to scheduled first.';
export const CHANGED_MEANWHILE =
  'Someone else just changed this interview. Refresh to see it.';
export const REASON_REQUIRED = 'Give the reason for the new time.';
export const OUTCOME_REASON_REQUIRED =
  'Give the reason for this status, for example why the candidate did not show.';
export const DETAILS_REASON_REQUIRED =
  'Give the reason for changing the place, interviewer or notes.';
export const SIDE_REQUIRED =
  'Say who asked for the new time: the candidate or the client.';
export const RESULT_WITH_MOVE =
  'Record the result without moving the interview to another time.';
export const RESULT_NEEDS_COMPLETED =
  'A result completes the interview: leave the status out or set it to Completed.';
export const RESULT_REASON_REQUIRED =
  'Give the reason for this result. Only Selected needs none.';
export const SIDE_WITHOUT_MOVE =
  'Say who asked only when the interview moves to another time.';
export const BREAKDOWN_TOO_BIG =
  'Too many line-ups for one breakdown. Narrow the dates.';
/** Most submissions one breakdown reads; more is a 422 (the filtered range is too wide). */
export const BREAKDOWN_MAX_SUBMISSIONS = 5000;
/** Most interviews one day or week report reads (T-2060); more is the same 422. */
export const BREAKDOWN_MAX_INTERVIEWS = 5000;

const PERSON = { select: { id: true, name: true } } as const;

/**
 * The submission brief plus the Excel INTERVIEWS sheet's columns (T-2468): the candidate's number and location, the
 * vendor that sent them and the recruiter who owns the card (the Reference column). Only for interviews: the shared
 * `SUBMISSION_BRIEF_SELECT` stays as it is. Every role that reads an interview also reads its candidate in full, phone
 * included (`candidateScope` covers each `submissionScope` row; Accounts reads neither), so no column is per role.
 */
export const INTERVIEW_SUBMISSION_SELECT = {
  ...SUBMISSION_BRIEF_SELECT,
  candidate: {
    select: {
      ...SUBMISSION_BRIEF_SELECT.candidate.select,
      phone: true,
      currentLocation: true,
      vendor: { select: { id: true, code: true, name: true } },
    },
  },
  // Who decides Selected and Dropped at the client (T-2516, D-22516), and whether a drop is Not joined (T-2513).
  requirement: {
    select: {
      ...SUBMISSION_BRIEF_SELECT.requirement.select,
      client: {
        select: {
          ...SUBMISSION_BRIEF_SELECT.requirement.select.client.select,
          ...JOINING_CONFIRMER_CLIENT,
        },
      },
    },
  },
  joining: { select: { joiningDate: true } },
  // Whether Dropped back to Joined corrects a drop after joining (T-2541).
  _count: JOINED_MOVES,
  owner: PERSON,
  // The post-interview outcome (T-2469): the Lineups badge and filter.
  postInterviewStatus: true,
  // `as const`, not `satisfies Prisma.SubmissionSelect`: the nested spread under `satisfies` doubled the API
  // typecheck's type count and ran tsc out of its default heap. INTERVIEW_SELECT below still checks the shape.
} as const;

/** The latest change row of each interview first (T-2468): the Reason of status column. */
const LAST_NOTE_ORDER = [
  { interviewId: 'asc' },
  { createdAt: 'desc' },
  { id: 'desc' },
] satisfies Prisma.InterviewChangeOrderByWithRelationInput[];

const INTERVIEW_SELECT = {
  id: true,
  round: true,
  scheduledAt: true,
  timeSet: true,
  status: true,
  location: true,
  mode: true,
  interviewerName: true,
  notes: true,
  rescheduleCount: true,
  originalScheduledAt: true,
  rescheduleSide: true,
  result: true,
  // The first change row says whether the first booking had a time (T-2241b, D-22241b).
  changes: {
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    take: 1,
    select: { fromScheduledAt: true, fromTimeSet: true, toTimeSet: true },
  },
  submission: { select: INTERVIEW_SUBMISSION_SELECT },
  createdBy: PERSON,
  createdAt: true,
} satisfies Prisma.InterviewSelect;

type InterviewRow = Prisma.InterviewGetPayload<{
  select: typeof INTERVIEW_SELECT;
}>;

const BREAKDOWN_SUBMISSION = {
  id: true,
  owner: PERSON,
  requirement: {
    select: {
      id: true,
      title: true,
      client: { select: { id: true, name: true } },
    },
  },
} satisfies Prisma.SubmissionSelect;

/** Interviews of live submissions (on the board). */
const ACTIVE: Prisma.InterviewWhereInput = { submission: LIVE_SUBMISSION };

/**
 * Whether the first booking had a time (T-2241b, D-22241b). A row from before the first time was
 * kept (`originalScheduledAt` null) is scheduled where it is, so its own `timeSet` answers. Else the
 * first change row does: the booking row (`fromScheduledAt` null) by its `toTimeSet`, an older first
 * row (a move, the booking row never written) by its `fromTimeSet`. No change row at all is an
 * interview from before day-only rounds existed, so it had a time.
 */
export function originalTimeSetOf(row: {
  timeSet: boolean;
  originalScheduledAt: Date | null;
  changes: {
    fromScheduledAt: Date | null;
    fromTimeSet: boolean;
    toTimeSet: boolean;
  }[];
}): boolean {
  if (row.originalScheduledAt === null) return row.timeSet;
  const first = row.changes[0];
  if (!first) return true;
  return first.fromScheduledAt === null ? first.toTimeSet : first.fromTimeSet;
}

function toResponse(
  caller: Caller,
  row: InterviewRow,
  lastNote: string | null,
  postInterviewNote: string | null,
  canFillClientForm: boolean,
): InterviewResponse {
  const { changes: _first, ...rest } = row;
  const { requirement, joining, _count, ...submission } = row.submission;
  const { client } = requirement;
  return {
    ...rest,
    submission: {
      ...submission,
      requirement: {
        id: requirement.id,
        code: requirement.code,
        title: requirement.title,
        client: { id: client.id, name: client.name },
      },
      postInterviewNote,
      joiningConfirmer: joiningConfirmerOf(client),
      confirmsJoined: confirmsJoined(caller, client),
      stageApprover: stageApproverOf(client),
      decidesStage: decidesStage(caller, client),
      joiningDate: fromDbDate(joining?.joiningDate ?? null),
      hasJoined: _count.stageChanges > 0,
    },
    canFillClientForm,
    lastNote,
    scheduledAt: row.scheduledAt.toISOString(),
    originalScheduledAt: (
      row.originalScheduledAt ?? row.scheduledAt
    ).toISOString(),
    originalTimeSet: originalTimeSetOf(row),
    pending: isInterviewPending(
      row.status,
      row.scheduledAt,
      row.result,
      row.submission.stage,
      new Date(),
      row.timeSet,
    ),
    notRecorded: isInterviewNotRecorded(
      row.status,
      row.scheduledAt,
      row.result,
      row.submission.stage,
      new Date(),
      row.timeSet,
    ),
    createdAt: row.createdAt.toISOString(),
  };
}

/**
 * True when a change would bring a dropped candidate's interview back to life: a new time, or
 * status set to Scheduled or Completed. Cancelled and No show stay allowed so staff can tidy up.
 */
export function revivesInterview(
  moved: boolean,
  statusChanged: boolean,
  status: InterviewStatus,
): boolean {
  return (
    moved ||
    (statusChanged && (status === 'SCHEDULED' || status === 'COMPLETED'))
  );
}

/**
 * True when a status change needs a free-text reason (T-1714, Excel FLOW-033, FLOW-034, D-2180):
 * every outcome (Completed, No show, Cancelled) does; going back to Scheduled does not.
 */
export function outcomeNeedsReason(
  statusChanged: boolean,
  status: InterviewStatus,
): boolean {
  return statusChanged && status !== 'SCHEDULED';
}

type Details = {
  location: string | null;
  interviewerName: string | null;
  notes: string | null;
  mode: InterviewMode | null;
};

/** Which column of the interview each tracked detail is (T-1710). */
const DETAIL_FIELD: Record<InterviewDetail, keyof Details> = {
  LOCATION: 'location',
  INTERVIEWER: 'interviewerName',
  NOTES: 'notes',
  MODE: 'mode',
};

/**
 * The tracking details a change edits (T-1710, Excel FLOW-051): a field sent with a value other than
 * the stored one. A missing field is left alone; `null` clears it, an edit when it had a value.
 */
export function editedDetails(
  current: Details,
  dto: Partial<Details>,
): InterviewDetail[] {
  return (Object.keys(DETAIL_FIELD) as InterviewDetail[]).filter((detail) => {
    const field = DETAIL_FIELD[detail];
    return dto[field] !== undefined && dto[field] !== current[field];
  });
}

/**
 * The before and after columns of a change-log row for the edited details; the others stay null, so
 * a row says exactly what it changed.
 */
export function detailChangeData(
  edited: readonly InterviewDetail[],
  current: Details,
  dto: Partial<Details>,
) {
  const pair = (detail: Exclude<InterviewDetail, 'MODE'>) => {
    const field = DETAIL_FIELD[detail];
    return edited.includes(detail)
      ? { from: current[field], to: dto[field] ?? null }
      : { from: null, to: null };
  };
  const location = pair('LOCATION');
  const interviewer = pair('INTERVIEWER');
  const notes = pair('NOTES');
  const mode = edited.includes('MODE')
    ? { from: current.mode, to: dto.mode ?? null }
    : { from: null, to: null };
  return {
    changedDetails: [...edited],
    fromLocation: location.from,
    toLocation: location.to,
    fromInterviewerName: interviewer.from,
    toInterviewerName: interviewer.to,
    fromNotes: notes.from,
    toNotes: notes.to,
    fromMode: mode.from,
    toMode: mode.to,
  };
}

/**
 * True when a change only gives a day-only interview its time on the same India day (T-2157, D-22157a): the time was
 * not known, so this is not a reschedule (no reason, side or count), though the change log keeps the before and after.
 */
export function timeOnlyAdded(
  current: { scheduledAt: Date; timeSet: boolean },
  next: { at: Date; timeSet: boolean },
): boolean {
  return (
    !current.timeSet &&
    next.timeSet &&
    indiaDay(next.at) === indiaDay(current.scheduledAt)
  );
}

/**
 * True when a change records a No show that drops the candidate (T-2357, D-22357): the status changes to No show
 * without a new time. A reschedule keeps the candidate in the interview stage.
 */
export function noShowRecorded(
  moved: boolean,
  statusChanged: boolean,
  status: InterviewStatus,
): boolean {
  return !moved && statusChanged && status === 'NO_SHOW';
}

/**
 * The pipeline stage an interview status moves the candidate to, with the note its stage-change
 * row carries; null leaves the stage alone.
 */
export function stageForStatus(
  status: InterviewStatus,
  round: number,
): { stage: Stage; note: string } | null {
  switch (status) {
    case 'SCHEDULED':
      return { stage: 'INTERVIEW_SCHEDULED', note: `Round ${round} scheduled` };
    case 'COMPLETED':
      return { stage: 'INTERVIEW_COMPLETED', note: `Round ${round} completed` };
    default:
      return null;
  }
}

/**
 * What the line-up counts (T-1764, Excel FLOW-032): the agency's chosen statuses
 * (`interviews.lineupStatuses`, default Scheduled, No show and Completed, D-1764, D-22469: an attended
 * round leaves the Interviews tab for the line-up) and whether days before
 * today keep every status (`interviews.lineupKeepHistory`, default on). `todayStart` is the start
 * of today in India.
 */
export type LineupRule = {
  statuses: readonly InterviewStatus[];
  keepHistory: boolean;
  todayStart: Date;
};

/** The built-in rule, used by specs: the setting's default statuses (Scheduled, No show and Completed), history kept. */
export const DEFAULT_LINEUP_RULE: LineupRule = {
  statuses:
    LINEUP_STATUS_SETS[APP_SETTINGS['interviews.lineupStatuses'].default],
  keepHistory: true,
  todayStart: new Date(0),
};

/** `range` cut off at the start of today: the days that are already past. */
function pastPart(
  range: Prisma.DateTimeFilter,
  todayStart: Date,
): Prisma.DateTimeFilter | null {
  const end = range.lt === undefined ? todayStart : new Date(range.lt as Date);
  const lt = end < todayStart ? end : todayStart;
  if (range.gte !== undefined && new Date(range.gte as Date) >= lt) return null;
  return { ...range, lt };
}

/**
 * The line-up counts a day by what happened that day (T-1723, Excel FLOW-033). Fresh: the
 * interview was first scheduled in the range, even if it moved later, so the original day keeps
 * its count. Rescheduled: it was moved at least once and now sits in the range. A row from
 * before `originalScheduledAt` existed (null) counts as scheduled where it is. Only the chosen
 * statuses count; days already past also count every status when history is kept (FLOW-032:
 * fresh/rescheduled flags and dated history are retained). With no range both are just the
 * status filter.
 */
export function lineupWhere(
  kind: 'FRESH' | 'RESCHEDULED',
  range?: Prisma.DateTimeFilter,
  rule: LineupRule = DEFAULT_LINEUP_RULE,
): Prisma.InterviewWhereInput {
  const status: Prisma.InterviewWhereInput['status'] = {
    in: [...rule.statuses],
  };
  const counted = (r: Prisma.DateTimeFilter): Prisma.InterviewWhereInput =>
    kind === 'RESCHEDULED'
      ? { rescheduleCount: { gt: 0 }, scheduledAt: r }
      : {
          OR: [
            { originalScheduledAt: r },
            { originalScheduledAt: null, scheduledAt: r },
          ],
        };
  if (!range) {
    return kind === 'RESCHEDULED'
      ? { status, rescheduleCount: { gt: 0 } }
      : { status };
  }
  const past = rule.keepHistory ? pastPart(range, rule.todayStart) : null;
  if (!past) return { status, ...counted(range) };
  return { OR: [{ status, ...counted(range) }, counted(past)] };
}

type Dimension = { id: string; label: string };

/** The groupings that read the submission (who, which client, which job); DAY and WEEK read the interview's date. */
type PeopleBy = Exclude<LineupBreakdownBy, 'DAY' | 'WEEK'>;

/**
 * The India day (DAY) or the week's Monday (WEEK) a line-up counts on (T-2060), as `YYYY-MM-DD`. A
 * Fresh line-up counts on the day it was first scheduled, a Rescheduled one on the day it sits now,
 * the same days `lineupWhere` reads, so the rows add up to the flat counts.
 */
export function lineupDayOf(
  by: 'DAY' | 'WEEK',
  kind: 'FRESH' | 'RESCHEDULED',
  interview: { scheduledAt: Date; originalScheduledAt: Date | null },
): string {
  const at =
    kind === 'FRESH'
      ? (interview.originalScheduledAt ?? interview.scheduledAt)
      : interview.scheduledAt;
  const day = indiaDay(at);
  return by === 'WEEK' ? weekStartOf(day) : day;
}

/** The recruiter, client or job a submission falls under in the breakdown. */
export function dimensionOf(
  by: PeopleBy,
  submission: {
    owner: { id: string; name: string };
    requirement: {
      id: string;
      title: string;
      client: { id: string; name: string };
    };
  },
): Dimension {
  if (by === 'RECRUITER') {
    return { id: submission.owner.id, label: submission.owner.name };
  }
  if (by === 'CLIENT') {
    const { id, name } = submission.requirement.client;
    return { id, label: name };
  }
  const { id, title, client } = submission.requirement;
  return { id, label: `${title} (${client.name})` };
}

/**
 * Adds per-submission counts into rows by dimension, biggest total first then label. The rows
 * add up to the counts the flat report gives for the same filters (T-1752).
 */
export function tallyBreakdown(
  entries: {
    dimension: Dimension;
    fresh: number;
    rescheduled: number;
  }[],
  order: 'TOTAL' | 'DATE' = 'TOTAL',
): InterviewLineupBreakdownRow[] {
  const rows = new Map<string, InterviewLineupBreakdownRow>();
  for (const entry of entries) {
    const row = rows.get(entry.dimension.id) ?? {
      id: entry.dimension.id,
      label: entry.dimension.label,
      fresh: 0,
      rescheduled: 0,
      total: 0,
    };
    row.fresh += entry.fresh;
    row.rescheduled += entry.rescheduled;
    row.total = row.fresh + row.rescheduled;
    rows.set(row.id, row);
  }
  return [...rows.values()].sort((a, b) =>
    order === 'DATE'
      ? a.id.localeCompare(b.id)
      : b.total - a.total || a.label.localeCompare(b.label),
  );
}

/** The breakdown body: its rows and their sums, which equal the flat counts for the same filters. */
function breakdownResponse(
  by: LineupBreakdownBy,
  items: InterviewLineupBreakdownRow[],
): InterviewLineupBreakdownResponse {
  const fresh = items.reduce((n, r) => n + r.fresh, 0);
  const rescheduled = items.reduce((n, r) => n + r.rescheduled, 0);
  return { by, items, fresh, rescheduled, total: fresh + rescheduled };
}

/**
 * The filters and sort for `when`, `from` and `to`. `where` is a plain `scheduledAt` filter, which
 * the line-up reads: it counts rounds by their day, so a day-only round counts on its day. `list` is
 * the filter for the interviews list: TODAY, `from` and `to` are days on `scheduledAt`, while
 * UPCOMING and PAST compare the round's start (`interviewStart`), so a day-only round stays
 * upcoming until its day is over (T-2157).
 */
export function timeFilter(
  query: Pick<ListInterviewsQuery, 'when' | 'from' | 'to'>,
  now: Date,
): {
  where: Prisma.DateTimeFilter | undefined;
  list: Prisma.InterviewWhereInput | undefined;
  order: 'asc' | 'desc';
} {
  const days: StartBound = {};
  let order: 'asc' | 'desc' = 'desc';
  if (query.when === 'TODAY') {
    Object.assign(days, indiaDayRange(indiaDay(now)));
    order = 'asc';
  }
  if (query.from) {
    const from = indiaDayRange(query.from).gte;
    days.gte = days.gte && days.gte > from ? days.gte : from;
  }
  if (query.to) {
    const to = indiaDayRange(query.to).lt;
    days.lt = days.lt && days.lt < to ? days.lt : to;
  }
  let started: StartBound | undefined;
  if (query.when === 'UPCOMING') {
    started = { gte: now };
    order = 'asc';
  } else if (query.when === 'PAST') {
    started = { lt: now };
  }
  const where: StartBound = { ...days };
  if (started?.gte) where.gte = days.gte && days.gte > now ? days.gte : now;
  if (started?.lt) where.lt = days.lt && days.lt < now ? days.lt : now;
  const list: Prisma.InterviewWhereInput[] = [];
  if (Object.keys(days).length > 0) list.push({ scheduledAt: days });
  if (started) list.push(interviewStartWhere(started));
  return {
    where: Object.keys(where).length > 0 ? where : undefined,
    list: list.length > 0 ? { AND: list } : undefined,
    order,
  };
}

/**
 * The post-interview outcome an interview change sets (T-2469, D-22469): the recorded result's
 * (`INTERVIEW_RESULT_POST_STATUS`), else the round done (`completedRoundPostStatus`) when the status
 * changed to Completed with no result. Null for every other change (No show, Cancelled, a reschedule,
 * details), which leaves the submission's outcome as it is.
 */
export function postInterviewOutcome(change: {
  round: number;
  status: InterviewStatus;
  statusChanged: boolean;
  result: InterviewResult | undefined;
}): PostInterviewStatus | null {
  if (change.result) return INTERVIEW_RESULT_POST_STATUS[change.result];
  if (change.statusChanged && change.status === 'COMPLETED') {
    return completedRoundPostStatus(change.round);
  }
  return null;
}

/**
 * A Scheduled or Not attended round whose candidate is on Lineups instead (T-2560a, D-22566, the Owner's answer: Lineups
 * only): dropped for any reason but Not attended; Not attended while at Selected or Joined; or a later round was attended.
 * A next round booked or missed after an attended one is not here: both tabs tell a fact of their own (D-22505).
 */
export const ON_LINEUPS_INSTEAD = {
  OR: [
    {
      submission: {
        stage: 'DROPPED',
        OR: [{ status: null }, { status: { not: 'NO_SHOW' } }],
      },
    },
    {
      status: 'NO_SHOW',
      submission: { stage: { in: ['SELECTED', 'JOINED'] } },
    },
    ATTENDED_LATER,
  ],
} satisfies Prisma.InterviewWhereInput;

/**
 * `?phase=` (T-2470): before attendance is Scheduled or No show, without the rounds whose candidate is on Lineups instead
 * (`ON_LINEUPS_INSTEAD`); attended is Completed; Cancelled is in neither.
 */
export function interviewPhaseWhere(
  phase: InterviewPhase,
): Prisma.InterviewWhereInput {
  const status = { in: [...INTERVIEW_PHASE_STATUSES[phase]] };
  return phase === 'PRE_ATTENDANCE'
    ? { status, NOT: ON_LINEUPS_INSTEAD }
    : { status };
}

/**
 * `?preAttendance=` (T-2470): the Interviews tab's Scheduled (never moved), Rescheduled (Scheduled,
 * moved at least once) and Not attended (No show), without the rounds of `ON_LINEUPS_INSTEAD`. The three do not overlap. Cancelled (T-2560, D-22560) is the latest
 * cancelled round of a candidate on neither tab otherwise: no round that stands, not a Lineups row, not dropped, so they
 * can be booked again. Prisma cannot compare a round with its siblings, so "latest" is an OR over the round numbers.
 */
export function preAttendanceWhere(
  value: InterviewTabStatus,
): Prisma.InterviewWhereInput {
  switch (value) {
    case 'SCHEDULED':
      return {
        status: 'SCHEDULED',
        rescheduleCount: 0,
        NOT: ON_LINEUPS_INSTEAD,
      };
    case 'RESCHEDULED':
      return {
        status: 'SCHEDULED',
        rescheduleCount: { gt: 0 },
        NOT: ON_LINEUPS_INSTEAD,
      };
    case 'NO_SHOW':
      return { status: 'NO_SHOW', NOT: ON_LINEUPS_INSTEAD };
    case 'CANCELLED':
      return {
        status: 'CANCELLED',
        submission: {
          stage: { not: 'DROPPED' },
          interviews: { none: STANDING_ROUND },
          NOT: LINEUP_ROW,
        },
        OR: Array.from({ length: MAX_ROUND }, (_, i) => ({
          round: i + 1,
          submission: { interviews: { none: { round: { gt: i + 1 } } } },
        })),
      };
  }
}

/** The filters `list` takes, without the page. */
type InterviewFilters = Omit<ListInterviewsQuery, 'page' | 'pageSize'>;

/**
 * The range of equal length just before `from`..`to` (India days, both included, T-2462): 7 days back to the 7 before,
 * one day to the day before.
 */
export function previousRange(
  from: string,
  to: string,
): { from: string; to: string } {
  const length = daysBetween(from, to) + 1;
  return { from: addDays(from, -length), to: addDays(from, -1) };
}

/** A KPI card of the Lineups strip (T-2462). */
export type InterviewCountCard = keyof Omit<
  InterviewCountsResponse,
  'previous' | 'tabs'
>;

/**
 * The list query behind each Lineups KPI card (T-2462, D-22462) on India day `today`, now and for the period before
 * (yesterday, last Monday to Sunday). Each is the query the card's link opens, so its count is that list's total:
 * Today the Today view, This week the week calendar, Upcoming the Upcoming view, Pending the Past view's Pending tab,
 * Selected and No show the Past view's tab narrowed to the week. Upcoming and Pending are counts of now (no previous).
 * Today and This week are every round not cancelled, attended ones included, as the dashboard's Interviews today
 * (`outcome: 'ALL'`, T-2508, D-22508d). The Upcoming and Pending lists show only rounds before attendance (T-2470), so
 * those counts take `phase: 'PRE_ATTENDANCE'` too, and so does No show (T-2560a); Selected stays the Completed rounds with that result.
 */
export function interviewCountQueries(today: string): {
  current: Record<InterviewCountCard, InterviewFilters>;
  previous: Record<keyof InterviewCountsResponse['previous'], InterviewFilters>;
} {
  const monday = weekStartOf(today);
  const week = { from: monday, to: addDays(monday, 6) };
  const lastWeek = previousRange(week.from, week.to);
  const yesterday = addDays(today, -1);
  return {
    current: {
      today: { when: 'TODAY', outcome: 'ALL' },
      thisWeek: { ...week, outcome: 'ALL' },
      upcoming: { when: 'UPCOMING', phase: 'PRE_ATTENDANCE' },
      pending: { when: 'PAST', result: 'PENDING', phase: 'PRE_ATTENDANCE' },
      selected: { when: 'PAST', ...week, result: 'SELECTED' },
      noShow: {
        when: 'PAST',
        ...week,
        status: 'NO_SHOW',
        phase: 'PRE_ATTENDANCE',
      },
    },
    previous: {
      today: { from: yesterday, to: yesterday, outcome: 'ALL' },
      thisWeek: { ...lastWeek, outcome: 'ALL' },
      selected: { when: 'PAST', ...lastWeek, result: 'SELECTED' },
      noShow: {
        when: 'PAST',
        ...lastWeek,
        status: 'NO_SHOW',
        phase: 'PRE_ATTENDANCE',
      },
    },
  };
}

/** The list query of "All" and of each status tab, in order, under the open list's filters (T-2377a): `interviewStatusQuery`, as the web's list sends it. */
export function interviewTabQueries(
  base: InterviewCountsQuery,
): InterviewFilters[] {
  return [undefined, ...INTERVIEW_LIST_STATUSES].map((status) => ({
    ...base,
    ...interviewStatusQuery(status, base.when, base.outcome),
  }));
}

/**
 * Interview rounds (T-305, D-037). Scheduling moves the candidate to Interview scheduled and
 * completing a round to Interview completed, forward only; every change of time or status
 * writes an `interview_changes` row, so a re-done round keeps its history.
 */
@Injectable()
export class InterviewsService {
  private readonly logger = new Logger(InterviewsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: AppSettingsService,
    private readonly selectedMail: SelectedConfirmationService,
  ) {}

  /** The agency's line-up rule, read fresh so a change applies at once (T-1764). */
  private async lineupRule(caller: Caller): Promise<LineupRule> {
    const [choice, keepHistory] = await Promise.all([
      this.settings.get('interviews.lineupStatuses', caller.agencyId),
      this.settings.get('interviews.lineupKeepHistory', caller.agencyId),
    ]);
    return {
      statuses: LINEUP_STATUS_SETS[choice],
      keepHistory,
      todayStart: indiaDayStart(indiaDay(new Date())),
    };
  }

  async list(
    caller: Caller,
    query: ListInterviewsQuery,
  ): Promise<InterviewPage> {
    const { filters, time } = await this.filters(caller, query, query.lineup);
    const where: Prisma.InterviewWhereInput = { AND: filters };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.interview.findMany({
        where,
        select: INTERVIEW_SELECT,
        orderBy: [{ scheduledAt: time.order }, { id: 'asc' }],
        ...pageArgs(query),
      }),
      this.prisma.interview.count({ where }),
    ]);
    const [notes, postNotes, forms] = await Promise.all([
      this.lastNotes(rows.map((row) => row.id)),
      latestPostInterviewNotes(
        this.prisma,
        rows.map((row) => row.submission),
      ),
      this.fillableForms(
        caller,
        rows.map((row) => row.submission.id),
      ),
    ]);
    return {
      items: rows.map((row) =>
        toResponse(
          caller,
          row,
          notes.get(row.id) ?? null,
          postNotes.get(row.submission.id) ?? null,
          forms.has(row.submission.id),
        ),
      ),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  /**
   * The line-up report (T-1648): how many interviews in the filtered range were never moved
   * (Fresh) and how many were moved at least once (Rescheduled). The sheet is `list` with the
   * same filters, so the counts and the sheet's totals match. `lineup` is ignored here.
   */
  async lineup(
    caller: Caller,
    query: InterviewFilters,
  ): Promise<InterviewLineupResponse> {
    // T-2462: the range before, of equal length, for the change line; only for a day range (the line-up sheet).
    const before =
      query.from && query.to && query.to >= query.from && !query.when
        ? previousRange(query.from, query.to)
        : null;
    const ranges = before ? [query, { ...query, ...before }] : [query];
    const wheres: Prisma.InterviewWhereInput[] = [];
    for (const range of ranges) {
      for (const filters of [
        await this.filters(caller, range, 'FRESH'),
        await this.filters(caller, range, 'RESCHEDULED'),
        await this.filters(caller, { ...range, result: 'SELECTED' }),
        await this.filters(caller, { ...range, status: 'NO_SHOW' }),
      ]) {
        wheres.push({ AND: filters.filters });
      }
    }
    const counts = await this.prisma.$transaction(
      wheres.map((where) => this.prisma.interview.count({ where })),
      READ_TRANSACTION,
    );
    const at = (i: number) => {
      const [fresh = 0, rescheduled = 0, selected = 0, noShow = 0] =
        counts.slice(i * 4, i * 4 + 4);
      return {
        fresh,
        rescheduled,
        total: fresh + rescheduled,
        selected,
        noShow,
      };
    };
    return { ...at(0), previous: before ? { ...before, ...at(1) } : null };
  }

  /**
   * The six numbers of the Lineups KPI strip (T-2462) and the period before for Today, This week, Selected and No
   * show. Each is `count` over the same filters `list` builds for the query of the card's view
   * (`interviewCountQueries`), so a card equals that list's total for the same caller scope. `tabs` are the totals of the
   * list under each status within `query` (`interviewTabQueries`, T-2377a); the cards ignore `query`. One snapshot of a
   * fixed number of counts.
   */
  async counts(
    caller: Caller,
    query: InterviewCountsQuery = {},
  ): Promise<InterviewCountsResponse> {
    const { current: now, previous: before } = interviewCountQueries(
      indiaDay(new Date()),
    );
    const queries = [
      now.today,
      now.thisWeek,
      now.upcoming,
      now.pending,
      now.selected,
      now.noShow,
      before.today,
      before.thisWeek,
      before.selected,
      before.noShow,
      ...interviewTabQueries(query),
    ];
    const wheres: Prisma.InterviewWhereInput[] = [];
    for (const each of queries) {
      wheres.push({ AND: (await this.filters(caller, each)).filters });
    }
    const [
      today = 0,
      thisWeek = 0,
      upcoming = 0,
      pending = 0,
      selected = 0,
      noShow = 0,
      lastDay = 0,
      lastWeek = 0,
      lastSelected = 0,
      lastNoShow = 0,
      all = 0,
      ...byStatus
    ] = await this.prisma.$transaction(
      wheres.map((where) => this.prisma.interview.count({ where })),
      READ_TRANSACTION,
    );
    return {
      today,
      thisWeek,
      upcoming,
      pending,
      selected,
      noShow,
      previous: {
        today: lastDay,
        thisWeek: lastWeek,
        selected: lastSelected,
        noShow: lastNoShow,
      },
      tabs: {
        all,
        ...(Object.fromEntries(
          INTERVIEW_LIST_STATUSES.map((status, i) => [
            status,
            byStatus[i] ?? 0,
          ]),
        ) as Record<InterviewListStatus, number>),
      },
    };
  }

  /**
   * The line-up counts grouped by recruiter, client or job (T-1752, Excel FLOW-035). The same
   * filters, scope and `lineupWhere` as `lineup`, so the rows add up to its counts. Counts are
   * per submission in the database, then folded by the grouping; a range with more than
   * `BREAKDOWN_MAX_SUBMISSIONS` submissions is a 422.
   */
  async lineupBreakdown(
    caller: Caller,
    query: LineupBreakdownQuery,
  ): Promise<InterviewLineupBreakdownResponse> {
    const by = query.by;
    if (by === 'DAY' || by === 'WEEK')
      return this.lineupByDate(caller, query, by);
    const countsOf = async (kind: 'FRESH' | 'RESCHEDULED') => {
      const { filters } = await this.filters(caller, query, kind);
      const groups = await this.prisma.interview.groupBy({
        by: ['submissionId'],
        where: { AND: filters },
        _count: { _all: true },
        orderBy: { submissionId: 'asc' },
        take: BREAKDOWN_MAX_SUBMISSIONS + 1,
      });
      if (groups.length > BREAKDOWN_MAX_SUBMISSIONS) {
        this.logger.warn(
          `Line-up breakdown refused: over ${BREAKDOWN_MAX_SUBMISSIONS} submissions.`,
        );
        throw new UnprocessableEntityException(BREAKDOWN_TOO_BIG);
      }
      return groups;
    };
    const fresh = await countsOf('FRESH');
    const rescheduled = await countsOf('RESCHEDULED');
    const ids = [
      ...new Set([...fresh, ...rescheduled].map((g) => g.submissionId)),
    ];
    const submissions: Prisma.SubmissionGetPayload<{
      select: typeof BREAKDOWN_SUBMISSION;
    }>[] = [];
    for (let i = 0; i < ids.length; i += 1000) {
      submissions.push(
        ...(await this.prisma.submission.findMany({
          where: { id: { in: ids.slice(i, i + 1000) } },
          select: BREAKDOWN_SUBMISSION,
        })),
      );
    }
    const byId = new Map(submissions.map((s) => [s.id, s]));
    const entries = ids.flatMap((id) => {
      const submission = byId.get(id);
      if (!submission) return [];
      return [
        {
          dimension: dimensionOf(by, submission),
          fresh: fresh.find((g) => g.submissionId === id)?._count._all ?? 0,
          rescheduled:
            rescheduled.find((g) => g.submissionId === id)?._count._all ?? 0,
        },
      ];
    });
    return breakdownResponse(by, tallyBreakdown(entries));
  }

  /**
   * The daily and weekly line-up report (T-2060, Excel FLOW-035): the same filters, scope and
   * `lineupWhere` as `lineup`, counted per India day or week by `lineupDayOf`, oldest first. Reads
   * only the two dates of each interview; more than `BREAKDOWN_MAX_INTERVIEWS` of a kind is a 422.
   */
  private async lineupByDate(
    caller: Caller,
    query: LineupBreakdownQuery,
    by: 'DAY' | 'WEEK',
  ): Promise<InterviewLineupBreakdownResponse> {
    const entries: Parameters<typeof tallyBreakdown>[0] = [];
    for (const kind of ['FRESH', 'RESCHEDULED'] as const) {
      const { filters } = await this.filters(caller, query, kind);
      const rows = await this.prisma.interview.findMany({
        where: { AND: filters },
        select: { scheduledAt: true, originalScheduledAt: true },
        orderBy: { id: 'asc' },
        take: BREAKDOWN_MAX_INTERVIEWS + 1,
      });
      if (rows.length > BREAKDOWN_MAX_INTERVIEWS) {
        this.logger.warn(
          `Line-up report refused: over ${BREAKDOWN_MAX_INTERVIEWS} interviews.`,
        );
        throw new UnprocessableEntityException(BREAKDOWN_TOO_BIG);
      }
      for (const row of rows) {
        const day = lineupDayOf(by, kind, row);
        entries.push({
          dimension: { id: day, label: day },
          fresh: kind === 'FRESH' ? 1 : 0,
          rescheduled: kind === 'RESCHEDULED' ? 1 : 0,
        });
      }
    }
    return breakdownResponse(by, tallyBreakdown(entries, 'DATE'));
  }

  private async filters(
    caller: Caller,
    query: InterviewFilters,
    lineup?: 'FRESH' | 'RESCHEDULED',
  ) {
    const filters: Prisma.InterviewWhereInput[] = [
      interviewScope(caller),
      ACTIVE,
    ];
    const time = timeFilter(query, new Date());
    if (lineup) {
      filters.push(
        lineupWhere(lineup, time.where, await this.lineupRule(caller)),
      );
    } else if (time.list) filters.push(time.list);
    if (query.status) filters.push({ status: query.status });
    if (query.outcome) filters.push(interviewOutcomeWhere(query.outcome));
    if (query.result) {
      filters.push(interviewResultFilterWhere(query.result, new Date()));
    }
    if (query.phase) filters.push(interviewPhaseWhere(query.phase));
    if (query.preAttendance) {
      filters.push(preAttendanceWhere(query.preAttendance));
    }
    if (query.postInterviewStatus) {
      filters.push({
        submission: postInterviewStatusWhere(query.postInterviewStatus),
      });
    }
    if (query.submissionId) filters.push({ submissionId: query.submissionId });
    if (query.candidateId) {
      filters.push({ submission: { candidateId: query.candidateId } });
    }
    if (query.q) {
      filters.push({ submission: submissionSearch(query.q) });
    }
    return { filters, time };
  }

  async findOne(caller: Caller, id: string): Promise<InterviewResponse> {
    const row = await this.visible(caller, id);
    const [notes, postNotes, forms] = await Promise.all([
      this.lastNotes([row.id]),
      latestPostInterviewNotes(this.prisma, [row.submission]),
      this.fillableForms(caller, [row.submission.id]),
    ]);
    return toResponse(
      caller,
      row,
      notes.get(row.id) ?? null,
      postNotes.get(row.submission.id) ?? null,
      forms.has(row.submission.id),
    );
  }

  /**
   * The submissions of these whose client form the caller may fill (T-2509): what
   * `PATCH /submissions/:id/client-answers` accepts (`submissionWriteScope`, not dropped, a client with live questions or a
   * candidate detail still blank, T-2540).
   * One read, bounded by the page's ids.
   */
  private async fillableForms(
    caller: Caller,
    submissionIds: string[],
  ): Promise<Set<string>> {
    if (submissionIds.length === 0) return new Set();
    const rows = await this.prisma.submission.findMany({
      where: {
        AND: [
          { id: { in: submissionIds } },
          submissionWriteScope(caller),
          LIVE_SUBMISSION,
          {
            stage: { not: 'DROPPED' },
            OR: [
              {
                requirement: {
                  client: {
                    submissionCustomFields: { some: { archivedAt: null } },
                  },
                },
              },
              { candidate: CLIENT_FORM_DETAIL_MISSING },
            ],
          },
        ],
      },
      select: { id: true },
    });
    return new Set(rows.map((row) => row.id));
  }

  /**
   * Why each interview has its present status (T-2468, T-2560, Excel INTERVIEWS "Reason of status"): the note of its
   * latest change of status, reschedule or result. A later edit of the details, or a time added to a day-only round, says
   * something else, so it is passed over. Null when that row has none. The ids are one page's rows already read in scope,
   * so the read is bounded by the page size.
   */
  private async lastNotes(ids: string[]): Promise<Map<string, string | null>> {
    if (ids.length === 0) return new Map();
    const { fields } = this.prisma.interviewChange;
    const rows = await this.prisma.interviewChange.findMany({
      where: {
        interviewId: { in: ids },
        OR: [
          { fromStatus: null },
          { NOT: { fromStatus: { equals: fields.toStatus } } },
          { result: { not: null } },
          { rescheduleSide: { not: null } },
          // A move from before the side was asked for (T-1751); a day-only round given its time is no move.
          {
            fromTimeSet: true,
            NOT: { fromScheduledAt: { equals: fields.toScheduledAt } },
          },
        ],
      },
      distinct: ['interviewId'],
      orderBy: LAST_NOTE_ORDER,
      select: { interviewId: true, note: true },
    });
    return new Map(rows.map((row) => [row.interviewId, row.note]));
  }

  /**
   * Schedules a round for a candidate in the caller's scope (404 otherwise; 400 when dropped).
   * The round defaults to the next one; a round that exists is a 409. A past time is allowed
   * (back-filling). In one transaction: the interview, its first change-log row and, forward
   * only, the move to Interview scheduled.
   */
  async create(
    caller: Caller,
    dto: CreateInterviewDto,
  ): Promise<InterviewResponse> {
    const submission = await this.prisma.submission.findFirst({
      where: {
        AND: [
          { id: dto.submissionId },
          submissionWriteScope(caller),
          LIVE_SUBMISSION,
        ],
      },
      select: { id: true, stage: true },
    });
    if (!submission) throw new NotFoundException(NO_SUBMISSION);
    if (submission.stage === 'DROPPED') throw new BadRequestException(DROPPED);
    const time = interviewTime(dto.scheduledAt);

    const id = await this.prisma.$transaction(async (tx) => {
      const scheduled = await scheduleRound(tx, {
        submissionId: submission.id,
        scheduledAt: time.at,
        timeSet: time.timeSet,
        round: dto.round,
        location: dto.location,
        mode: dto.mode,
        interviewerName: dto.interviewerName,
        notes: dto.notes,
        createdById: caller.id,
      });
      await notifyInterviewScheduled(tx, caller.id, {
        submissionId: submission.id,
        scheduledAt: time.at,
      });
      return scheduled;
    });
    return this.findOne(caller, id);
  }

  /**
   * Reschedules, changes the status or edits the details. Every change of time, status or a tracking
   * detail (place, interviewer, notes) writes one log row with before, after, who and the reason, and
   * each needs a reason (T-1714, T-1710). Moving a cancelled or no-show
   * interview to a new time re-opens it as scheduled (a re-done round). When the candidate is Dropped by that round's
   * own No show (D-22357), the same transaction brings them back to Interview scheduled through `changeStage`; dropped
   * for any other reason it is refused with `DROPPED_UPDATE` (T-2509, D-22509). A drop request still waiting
   * from that No show is cancelled. A completed interview
   * must be set back to scheduled (in the same request or an earlier one) before it can move to
   * another time; naming Completed again in the move does not count. A change of time or
   * status writes a log row; Scheduled and Completed advance the stage, forward only;
   * Cancelled and No show leave it. A round that leaves Completed takes its post-interview outcome back
   * (`undoRoundOutcome`, T-2509).
   */
  async update(
    caller: Actor,
    id: string,
    dto: UpdateInterviewDto,
  ): Promise<InterviewResponse> {
    const current = await this.visible(caller, id, true);
    const time = dto.scheduledAt
      ? interviewTime(dto.scheduledAt)
      : { at: current.scheduledAt, timeSet: current.timeSet };
    const scheduledAt = time.at;
    const timeAdded = timeOnlyAdded(current, time);
    const moved =
      !timeAdded &&
      (scheduledAt.getTime() !== current.scheduledAt.getTime() ||
        time.timeSet !== current.timeSet);
    if (moved) {
      if (!dto.note?.trim()) throw new BadRequestException(REASON_REQUIRED);
      if (!dto.rescheduleSide) throw new BadRequestException(SIDE_REQUIRED);
    } else if (dto.rescheduleSide) {
      throw new BadRequestException(SIDE_WITHOUT_MOVE);
    }
    const result = dto.result;
    if (result) {
      if (moved) throw new BadRequestException(RESULT_WITH_MOVE);
      if (dto.status && dto.status !== 'COMPLETED') {
        throw new BadRequestException(RESULT_NEEDS_COMPLETED);
      }
      if (interviewResultNeedsReason(result) && !dto.note?.trim()) {
        throw new BadRequestException(RESULT_REASON_REQUIRED);
      }
    }
    let status: InterviewStatus = result
      ? 'COMPLETED'
      : (dto.status ?? current.status);
    if (moved && current.status === 'COMPLETED' && status === 'COMPLETED') {
      throw new BadRequestException(COMPLETED_FIRST);
    }
    if (moved && !dto.status && current.status !== 'SCHEDULED') {
      status = 'SCHEDULED';
    }
    const statusChanged = status !== current.status;
    // A Selected result needs no reason (T-2059, D-2282); every other outcome keeps D-2180's rule.
    if (
      result !== 'SELECTED' &&
      outcomeNeedsReason(statusChanged, status) &&
      !dto.note?.trim()
    ) {
      throw new BadRequestException(OUTCOME_REASON_REQUIRED);
    }
    const edited = editedDetails(current, dto);
    if (edited.length > 0 && !dto.note?.trim()) {
      throw new BadRequestException(DETAILS_REASON_REQUIRED);
    }
    const resultChanged = result !== undefined && result !== current.result;
    // The same result sent again, alone, with another reason (T-2560): only the reason of the status changes.
    const reasonOnly =
      result !== undefined &&
      !resultChanged &&
      !statusChanged &&
      !timeAdded &&
      edited.length === 0 &&
      Boolean(dto.note?.trim()) &&
      (await this.lastNotes([id])).get(id)?.trim() !== dto.note?.trim();
    const nextResult =
      result ?? (status === 'COMPLETED' ? current.result : null);
    // The stage move a result made is undone with the result (T-2539, D-22533).
    const wrongMove =
      current.status === 'COMPLETED' && current.result && status !== 'COMPLETED'
        ? await resultMoveOf(
            this.prisma,
            current.submission.id,
            current.round,
            current.result,
          )
        : null;
    // A result, or a No show (T-2357, D-22357), moves the candidate like a person's move.
    const resultMove = result
      ? await this.resultMove(caller, current, {
          target: INTERVIEW_RESULT_MOVE[result],
          label: INTERVIEW_RESULT_LABEL[result],
          note: dto.note,
        })
      : noShowRecorded(moved, statusChanged, status)
        ? await this.resultMove(caller, current, {
            target: NO_SHOW_MOVE,
            label: SUBMISSION_STATUS_LABEL[NO_SHOW_MOVE.status],
            note: dto.note,
            // From wherever the wrong result put them (T-2539), else from the interview stages only.
            onlyFrom: wrongMove ? undefined : NO_SHOW_DROPS_FROM,
          })
        : wrongMove
          ? await this.resultMove(caller, current, {
              target:
                status === 'SCHEDULED'
                  ? { stage: 'INTERVIEW_SCHEDULED', status: null }
                  : wrongMove.before,
              label: takenBackLabel(current.result!),
              note: dto.note,
            })
          : null;

    try {
      await this.writeUpdate(caller, id, dto, {
        current,
        scheduledAt,
        timeSet: time.timeSet,
        timeAdded,
        moved,
        status,
        statusChanged,
        edited,
        result,
        resultChanged,
        reasonOnly,
        nextResult,
        resultMove,
        undoesDrop:
          wrongMove !== null &&
          resultMove?.from === 'DROPPED' &&
          resultMove.to !== 'DROPPED',
      });
    } catch (error) {
      // Two requests for one candidate at once trip the partial unique index (T-2128).
      if (isUniqueViolation(error))
        throw new ConflictException(ALREADY_PENDING);
      throw error;
    }
    // A Selected result that moved the candidate emails the line once (T-2364, D-22364); an ask mails on
    // approval instead. Best effort: the service logs and never throws.
    if (
      result &&
      !reasonOnly &&
      resultMove?.kind === 'MOVE' &&
      resultMove.to === 'SELECTED'
    ) {
      await this.selectedMail.send(resultMove.submissionId);
    }
    return this.findOne(caller, id);
  }

  /** The write of `update`, in one transaction; the checks are done. */
  private async writeUpdate(
    caller: Actor,
    id: string,
    dto: UpdateInterviewDto,
    plan: {
      current: InterviewRow;
      scheduledAt: Date;
      timeSet: boolean;
      timeAdded: boolean;
      moved: boolean;
      status: InterviewStatus;
      statusChanged: boolean;
      edited: ReturnType<typeof editedDetails>;
      result: InterviewResult | undefined;
      resultChanged: boolean;
      /** The same result with another reason: logged, and nothing moves or is told again (T-2560). */
      reasonOnly: boolean;
      nextResult: InterviewResult | null;
      resultMove: ResultMove | null;
      /** The update takes back the result that dropped the candidate, or asks to (T-2547), so the drop does not stand (T-2539). */
      undoesDrop: boolean;
    },
  ): Promise<void> {
    const {
      current,
      scheduledAt,
      timeSet,
      timeAdded,
      moved,
      status,
      statusChanged,
      edited,
      result,
      resultChanged,
      reasonOnly,
      nextResult,
      resultMove,
      undoesDrop,
    } = plan;
    const reason = dto.note?.trim() || null;
    const revives = revivesInterview(moved, statusChanged, status);
    await this.prisma.$transaction(async (tx) => {
      let comesBack = false;
      if (revives) {
        // Row lock, as in create: a drop landing between the read and the write is seen here.
        await tx.$queryRaw`
          SELECT "id" FROM "submissions" WHERE "id" = ${current.submission.id} FOR UPDATE`;
        const locked = await tx.submission.findUniqueOrThrow({
          where: { id: current.submission.id },
          select: { stage: true, status: true },
        });
        if (locked.stage === 'DROPPED' && !undoesDrop) {
          // A new date for the No show that dropped the candidate brings them back (T-2509); any other drop stands.
          comesBack =
            moved &&
            current.status === 'NO_SHOW' &&
            status === 'SCHEDULED' &&
            locked.status === NO_SHOW_MOVE.status &&
            (await droppedByNoShow(tx, current.submission.id, current.round));
          if (!comesBack) throw new BadRequestException(DROPPED_UPDATE);
          await assertMoveAllowed(tx, {
            submissionId: current.submission.id,
            from: 'DROPPED',
            to: 'INTERVIEW_SCHEDULED',
            note: reason,
          });
        }
      }
      const { count } = await tx.interview.updateMany({
        where: {
          id,
          scheduledAt: current.scheduledAt,
          timeSet: current.timeSet,
          status: current.status,
        },
        data: {
          scheduledAt,
          timeSet,
          status,
          result: nextResult,
          // The first time is kept: a row from before the column existed gets it now.
          ...(moved
            ? {
                rescheduleCount: { increment: 1 },
                rescheduleSide: dto.rescheduleSide,
                originalScheduledAt:
                  current.originalScheduledAt ?? current.scheduledAt,
              }
            : {}),
          location: dto.location,
          mode: dto.mode,
          interviewerName: dto.interviewerName,
          notes: dto.notes,
        },
      });
      if (count === 0) throw new ConflictException(CHANGED_MEANWHILE);
      if (
        !moved &&
        !timeAdded &&
        !statusChanged &&
        edited.length === 0 &&
        !resultChanged &&
        !reasonOnly
      ) {
        return;
      }
      await tx.interviewChange.create({
        data: {
          interviewId: id,
          fromScheduledAt: current.scheduledAt,
          toScheduledAt: scheduledAt,
          fromTimeSet: current.timeSet,
          toTimeSet: timeSet,
          fromStatus: current.status,
          toStatus: status,
          changedById: caller.id,
          note: dto.note ?? null,
          rescheduleSide: moved ? dto.rescheduleSide : null,
          result: resultChanged || reasonOnly ? result : null,
          ...detailChangeData(edited, current, dto),
        },
      });
      if (reasonOnly && result) {
        // The new reason shows on Lineups too, while the outcome there is still this result's.
        const to = INTERVIEW_RESULT_POST_STATUS[result];
        const { postInterviewStatus } = await tx.submission.findUniqueOrThrow({
          where: { id: current.submission.id },
          select: { postInterviewStatus: true },
        });
        if (postInterviewStatus === to) {
          await setPostInterviewStatus(tx, {
            submissionId: current.submission.id,
            to,
            changedById: caller.id,
            note: roundOutcomeNote(current.round, to, reason),
          });
        }
        return;
      }
      if (resultChanged && result) {
        await notifyInterviewResult(tx, caller.id, {
          submissionId: current.submission.id,
          label: INTERVIEW_RESULT_LABEL[result],
        });
      }
      if (current.status === 'COMPLETED' && status !== 'COMPLETED') {
        const label = INTERVIEW_STATUS_LABEL[status];
        await undoRoundOutcome(tx, {
          submissionId: current.submission.id,
          interviewId: id,
          round: current.round,
          why: `Round ${current.round} was changed from Completed to ${label}.${reason ? ` ${reason}` : ''}`,
          stageAfter:
            resultMove?.kind === 'MOVE'
              ? resultMove.to
              : current.submission.stage,
          changedById: caller.id,
        });
      }
      // The result was taken back or changed (T-2509a): a request it raised must not move the candidate later.
      const resultGone =
        current.status === 'COMPLETED' && status !== 'COMPLETED';
      if (resultGone || (resultChanged && current.result !== null)) {
        await cancelRoundRequest(tx, {
          submissionId: current.submission.id,
          round: current.round,
          raisedBy: 'RESULT',
          changedById: caller.id,
          note: `${resultGone ? `Round ${current.round} is no longer Completed.` : `The result of round ${current.round} was changed.`}${reason ? ` ${reason}` : ''}`,
        });
      }
      if (status === 'COMPLETED' && statusChanged) {
        // Completed again: a request to undo the result that was taken back must not move the candidate later (T-2539).
        await cancelRoundRequest(tx, {
          submissionId: current.submission.id,
          round: current.round,
          raisedBy: 'TAKEN_BACK',
          changedById: caller.id,
          note: `Round ${current.round} is Completed again.${reason ? ` ${reason}` : ''}`,
        });
      }
      if (current.status === 'NO_SHOW' && status !== 'NO_SHOW' && revives) {
        await cancelRoundRequest(tx, {
          submissionId: current.submission.id,
          round: current.round,
          raisedBy: 'NO_SHOW',
          changedById: caller.id,
          note: `Round ${current.round} is no longer Not attended.${reason ? ` ${reason}` : ''}`,
        });
      }
      if (comesBack) {
        try {
          await changeStage(tx, {
            submissionId: current.submission.id,
            from: 'DROPPED',
            to: 'INTERVIEW_SCHEDULED',
            status: null,
            note: `Round ${current.round} rescheduled${reason ? `. ${reason}` : ''}`,
            changedById: caller.id,
          });
        } catch (error) {
          // One live submission per candidate and job (partial unique index): they were put forward again since.
          if (isUniqueViolation(error)) {
            throw new ConflictException(ALREADY_BACK);
          }
          throw error;
        }
        await takeBackOutcome(tx, {
          submissionId: current.submission.id,
          from: 'DROPPED',
          to: 'INTERVIEW_SCHEDULED',
          status: null,
          note: reason,
          changedById: caller.id,
        });
        return;
      }
      // The post-interview outcome (T-2469, D-22469): from the result, or the round done when completed with none.
      const outcome = postInterviewOutcome({
        round: current.round,
        status,
        statusChanged,
        result: resultChanged ? result : undefined,
      });
      // A result that asks for the move (T-2479, D-22479) sets its outcome only when the request is approved: the
      // request carries it. The round done still shows at once when this update completes the round, so the row is on
      // Lineups while the request waits.
      const asks = resultMove?.kind === 'ASK';
      const now = asks
        ? postInterviewOutcome({
            round: current.round,
            status,
            statusChanged,
            result: undefined,
          })
        : outcome;
      if (now) {
        await setPostInterviewStatus(tx, {
          submissionId: current.submission.id,
          to: now,
          changedById: caller.id,
          // The typed reason is the reason of the status on Lineups (T-2509). While a result waits for approval the
          // reason is the request's, and comes with the outcome when it is approved (`approvedOutcomeNote`).
          note: roundOutcomeNote(current.round, now, asks ? null : reason),
        });
      }
      if (resultMove?.kind === 'ASK') {
        // A dropping or selecting result, or No show (T-2357), of someone who does not decide the move asks for it (T-2128); the
        // round is still marked.
        await raiseStageRequest(tx, {
          postInterviewStatus: outcome,
          submissionId: resultMove.submissionId,
          candidateName: resultMove.candidateName,
          requester: caller,
          from: resultMove.from,
          to: resultMove.to,
          toStatus: resultMove.status,
          note: resultMove.note,
        });
        return;
      }
      if (resultMove) {
        // A result is a person's move (T-2059): the same `changeStage` as `POST /submissions/:id/move`.
        try {
          await changeStage(tx, {
            submissionId: resultMove.submissionId,
            from: resultMove.from,
            to: resultMove.to,
            status: resultMove.status,
            note: resultMove.note,
            changedById: caller.id,
          });
        } catch (error) {
          // One live submission per candidate and job, as for a No show brought back.
          if (undoesDrop && isUniqueViolation(error)) {
            throw new ConflictException(ALREADY_BACK);
          }
          throw error;
        }
        // Selected: a later round already booked is no longer needed (T-2560). A drop cancels them in `changeStage`.
        if (resultMove.to === 'SELECTED') {
          await cancelComingRounds(tx, {
            submissionId: resultMove.submissionId,
            changedById: caller.id,
            why: CANCELLED_BY_SELECTION,
            note: reason,
            now: new Date(),
          });
        }
        // Only what the result or the undo above has not set already (T-2547).
        await takeBackOutcome(tx, {
          submissionId: resultMove.submissionId,
          from: resultMove.from,
          to: resultMove.to,
          status: resultMove.status,
          note: reason,
          changedById: caller.id,
        });
        return;
      }
      if (result || (!moved && !statusChanged)) return;
      const move = stageForStatus(status, current.round);
      if (move) {
        await advanceStage(
          tx,
          current.submission.id,
          move.stage,
          caller.id,
          move.note,
        );
      }
    });
  }

  /**
   * Where a result (T-2059, D-2282) or a No show (T-2357, D-22357) puts the candidate, checked like a person's move
   * before the transaction: a move to Selected or Dropped by someone who does not decide it (`approvalFor`: anyone but the
   * client's Manager and the Owner, T-2516, D-22516) raises a stage-change request instead (`ASK`, T-2128, D-2371; 409
   * while one is already waiting), and the agency's pipeline rules apply (D-662). Null when the
   * candidate is already at that stage and status, or (with `onlyFrom`) at a stage it does not move from.
   */
  private async resultMove(
    caller: Caller,
    current: InterviewRow,
    move: {
      target: { stage: Stage; status: SubmissionStatus | null };
      label: string;
      note: string | null | undefined;
      onlyFrom?: readonly Stage[];
    },
  ): Promise<ResultMove | null> {
    const { target, label, note, onlyFrom } = move;
    const submission = await this.prisma.submission.findUniqueOrThrow({
      where: { id: current.submission.id },
      select: {
        stage: true,
        status: true,
        candidate: { select: { name: true } },
        stageRequests: { where: { status: 'PENDING' }, select: { id: true } },
        joining: { select: { id: true } },
        _count: JOINED_MOVES,
        requirement: { select: { client: { select: ONBOARDING_CLIENT } } },
      },
    });
    if (
      (submission.stage === target.stage &&
        submission.status === target.status) ||
      (onlyFrom && !onlyFrom.includes(submission.stage))
    ) {
      return null;
    }
    const asks =
      approvalFor(caller, submission.requirement.client, {
        from: submission.stage,
        to: target.stage,
        hasJoining: submission.joining !== null,
        hasJoined: submission._count.stageChanges > 0,
      }) !== null;
    if (asks && submission.stageRequests.length > 0) {
      throw new ConflictException(ALREADY_PENDING);
    }
    if (submission.stage !== target.stage) {
      await assertMoveAllowed(this.prisma, {
        submissionId: current.submission.id,
        from: submission.stage,
        to: target.stage,
        note,
      });
      if (!asks) {
        await assertOutcomeDecider(this.prisma, caller, {
          submissionId: current.submission.id,
          from: submission.stage,
          to: target.stage,
        });
      }
    }
    const reason = note?.trim();
    return {
      kind: asks ? 'ASK' : 'MOVE',
      candidateName: submission.candidate.name,
      submissionId: current.submission.id,
      from: submission.stage,
      to: target.stage,
      status: target.status,
      note: `Round ${current.round}: ${label}${reason ? `. ${reason}` : ''}`,
    };
  }

  /** The change log of one interview, newest first, paginated. */
  async changes(
    caller: Caller,
    id: string,
    query: PaginationQuery,
  ): Promise<InterviewChangePage> {
    await this.visible(caller, id);
    const where: Prisma.InterviewChangeWhereInput = { interviewId: id };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.interviewChange.findMany({
        where,
        select: {
          id: true,
          fromScheduledAt: true,
          toScheduledAt: true,
          fromTimeSet: true,
          toTimeSet: true,
          fromStatus: true,
          toStatus: true,
          note: true,
          rescheduleSide: true,
          result: true,
          changedDetails: true,
          fromLocation: true,
          toLocation: true,
          fromInterviewerName: true,
          toInterviewerName: true,
          fromNotes: true,
          toNotes: true,
          fromMode: true,
          toMode: true,
          changedBy: PERSON,
          createdAt: true,
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        ...pageArgs(query),
      }),
      this.prisma.interviewChange.count({ where }),
    ]);
    return {
      items: rows.map((row) => ({
        ...row,
        fromScheduledAt: row.fromScheduledAt?.toISOString() ?? null,
        toScheduledAt: row.toScheduledAt.toISOString(),
        createdAt: row.createdAt.toISOString(),
      })),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  /** An interview of an active submission in the caller's scope (write scope for a change, D-591), or 404. */
  private async visible(
    caller: Caller,
    id: string,
    forWrite = false,
  ): Promise<InterviewRow> {
    const row = await this.prisma.interview.findFirst({
      where: {
        AND: [
          { id },
          forWrite ? interviewWriteScope(caller) : interviewScope(caller),
          ACTIVE,
        ],
      },
      select: INTERVIEW_SELECT,
    });
    if (!row) throw new NotFoundException(NOT_FOUND);
    return row;
  }
}
