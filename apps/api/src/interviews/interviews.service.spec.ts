import { CLIENT_FORM_DETAIL_MISSING } from '../submissions/client-tracker.js';
import { matchesRow } from '../common/vendor-scope-spec.js';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Logger,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  APP_SETTINGS,
  CLIENT_FIELDS_REQUIRED_FOR_INTERVIEW,
  INTERVIEW_RESULT_POST_STATUS,
  LINEUP_STATUS_SETS,
  NO_SHOW_DROPS_FROM,
  type Role,
} from '@fa/shared';
import { addDays, indiaDay, indiaDayStart } from '../common/date-only.js';
import {
  interviewScope,
  interviewWriteScope,
  submissionScope,
  submissionWriteScope,
} from '../common/data-scope.js';
import {
  interviewOutcomeWhere,
  interviewResultFilterWhere,
} from '../common/interview-outcome.js';
import { Prisma } from '../generated/prisma/client.js';
import { CANCELLED_BY_SELECTION } from './cancel-coming-rounds.js';
import { MAX_ROUND } from './dto/create-interview.dto.js';
import type { ListInterviewsQuery } from './dto/list-interviews.query.js';
import { LINEUP_ROW } from '../submissions/lineups.js';
import {
  LIVE_SUBMISSION,
  SUBMISSION_BRIEF_SELECT,
  submissionSearch,
} from '../common/live-submission.js';
import type { AppSettingsService } from '../app-settings/app-settings.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { SelectedConfirmationService } from '../mail/selected-confirmation.service.js';
import { JOINING_CONFIRMER_CLIENT } from '../clients/onboarding-owner.js';
import { NO_SUBMISSION } from '../submissions/submission-messages.js';
import {
  ALREADY_BACK,
  BREAKDOWN_MAX_INTERVIEWS,
  BREAKDOWN_MAX_SUBMISSIONS,
  BREAKDOWN_TOO_BIG,
  CHANGED_MEANWHILE,
  RESULT_NEEDS_COMPLETED,
  RESULT_REASON_REQUIRED,
  RESULT_WITH_MOVE,
  COMPLETED_FIRST,
  DROPPED,
  DROPPED_UPDATE,
  DETAILS_REASON_REQUIRED,
  INTERVIEW_SUBMISSION_SELECT,
  InterviewsService,
  OUTCOME_REASON_REQUIRED,
  REASON_REQUIRED,
  SIDE_REQUIRED,
  SIDE_WITHOUT_MOVE,
  detailChangeData,
  dimensionOf,
  editedDetails,
  lineupDayOf,
  tallyBreakdown,
  DEFAULT_LINEUP_RULE,
  lineupWhere,
  nextRound,
  noShowRecorded,
  interviewPhaseWhere,
  ON_LINEUPS_INSTEAD,
  postInterviewOutcome,
  preAttendanceWhere,
  originalTimeSetOf,
  outcomeNeedsReason,
  revivesInterview,
  roundTaken,
  stageForStatus,
  timeFilter,
  timeOnlyAdded,
} from './interviews.service.js';
import {
  interviewStart,
  interviewStartWhere,
  interviewTime,
  type StartBound,
} from './schedule-round.js';
import { assertMoveAllowed } from '../pipeline-config/pipeline-rules.js';
import {
  assertOutcomeDecider,
  changeStage,
} from '../submissions/change-stage.js';
import {
  ALREADY_PENDING,
  raiseStageRequest,
} from '../stage-requests/raise-stage-request.js';
import {
  notifyInterviewResult,
  notifyInterviewScheduled,
} from '../submissions/activity-notices.js';

vi.mock('../submissions/activity-notices.js', () => ({
  notifyInterviewScheduled: vi.fn(),
  notifyInterviewResult: vi.fn(),
}));

// The move a No show makes (T-2357) goes through the shared move helpers; they are spied on here and
// tested in their own specs. The other helpers of those modules stay real.
vi.mock('../pipeline-config/pipeline-rules.js', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  assertMoveAllowed: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('../submissions/change-stage.js', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  assertOutcomeDecider: vi.fn().mockResolvedValue(undefined),
  changeStage: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('../stage-requests/raise-stage-request.js', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  raiseStageRequest: vi.fn().mockResolvedValue('request-1'),
}));

describe('originalTimeSetOf (T-2241b)', () => {
  const day = new Date('2026-12-06T18:30:00Z');
  const row = (
    over: Partial<Parameters<typeof originalTimeSetOf>[0]> = {},
  ): Parameters<typeof originalTimeSetOf>[0] => ({
    timeSet: true,
    originalScheduledAt: day,
    changes: [],
    ...over,
  });
  it('reads the booking row: a day alone stays a day alone after the round moves with a time', () => {
    expect(
      originalTimeSetOf(
        row({
          changes: [
            { fromScheduledAt: null, fromTimeSet: true, toTimeSet: false },
          ],
        }),
      ),
    ).toBe(false);
    expect(
      originalTimeSetOf(
        row({
          timeSet: false,
          changes: [
            { fromScheduledAt: null, fromTimeSet: true, toTimeSet: true },
          ],
        }),
      ),
    ).toBe(true);
  });
  it('reads the before side when the first row is a move (no booking row)', () => {
    expect(
      originalTimeSetOf(
        row({
          changes: [
            { fromScheduledAt: day, fromTimeSet: false, toTimeSet: true },
          ],
        }),
      ),
    ).toBe(false);
  });
  it('uses the round itself with no first time kept, and a time with no change row', () => {
    expect(
      originalTimeSetOf(row({ originalScheduledAt: null, timeSet: false })),
    ).toBe(false);
    expect(originalTimeSetOf(row())).toBe(true);
  });
});

describe('editedDetails and detailChangeData (T-1710)', () => {
  const current = {
    location: 'Pune',
    interviewerName: null,
    notes: 'Bring ID',
    mode: null,
  };
  it('names a sent field that differs, ignores a missing or equal one', () => {
    expect(editedDetails(current, {})).toEqual([]);
    expect(
      editedDetails(current, { location: 'Pune', interviewerName: null }),
    ).toEqual([]);
    expect(
      editedDetails(current, {
        location: null,
        interviewerName: 'Deepa',
        notes: 'Bring ID',
      }),
    ).toEqual(['LOCATION', 'INTERVIEWER']);
  });
  it('keeps before and after only for the edited fields', () => {
    expect(
      detailChangeData(['LOCATION'], current, { location: null, notes: 'x' }),
    ).toEqual({
      changedDetails: ['LOCATION'],
      fromLocation: 'Pune',
      toLocation: null,
      fromInterviewerName: null,
      toInterviewerName: null,
      fromNotes: null,
      toNotes: null,
      fromMode: null,
      toMode: null,
    });
  });
  it('tracks the mode as a detail with its before and after (T-2157)', () => {
    expect(editedDetails(current, { mode: 'VIDEO' })).toEqual(['MODE']);
    expect(
      editedDetails({ ...current, mode: 'VIDEO' }, { mode: 'VIDEO' }),
    ).toEqual([]);
    expect(
      detailChangeData(['MODE'], { ...current, mode: 'PHONE' }, { mode: null }),
    ).toMatchObject({
      changedDetails: ['MODE'],
      fromMode: 'PHONE',
      toMode: null,
    });
  });
});

describe('interviewTime and timeOnlyAdded (T-2157)', () => {
  it('reads a day as the start of the India day with no time, a date-time as that instant', () => {
    expect(interviewTime('2026-11-25')).toEqual({
      at: new Date('2026-11-24T18:30:00.000Z'),
      timeSet: false,
    });
    expect(interviewTime('2026-11-25T15:00:00+05:30')).toEqual({
      at: new Date('2026-11-25T09:30:00.000Z'),
      timeSet: true,
    });
  });
  it('counts a time given on the same day as added, not a move', () => {
    const dayOnly = {
      scheduledAt: new Date('2026-11-24T18:30:00.000Z'),
      timeSet: false,
    };
    expect(
      timeOnlyAdded(dayOnly, interviewTime('2026-11-25T15:00:00+05:30')),
    ).toBe(true);
    expect(
      timeOnlyAdded(dayOnly, interviewTime('2026-11-26T15:00:00+05:30')),
    ).toBe(false);
    expect(timeOnlyAdded(dayOnly, interviewTime('2026-11-25'))).toBe(false);
    expect(
      timeOnlyAdded(
        { ...dayOnly, timeSet: true },
        interviewTime('2026-11-25T15:00:00+05:30'),
      ),
    ).toBe(false);
  });
});

describe('outcomeNeedsReason (T-1714)', () => {
  it('asks a reason for every outcome status, not for a return to Scheduled or no change', () => {
    expect(outcomeNeedsReason(true, 'COMPLETED')).toBe(true);
    expect(outcomeNeedsReason(true, 'NO_SHOW')).toBe(true);
    expect(outcomeNeedsReason(true, 'CANCELLED')).toBe(true);
    expect(outcomeNeedsReason(true, 'SCHEDULED')).toBe(false);
    expect(outcomeNeedsReason(false, 'NO_SHOW')).toBe(false);
  });
});

describe('nextRound', () => {
  it('starts at 1 and goes one past the last round', () => {
    expect(nextRound(null)).toBe(1);
    expect(nextRound(1)).toBe(2);
    expect(nextRound(4)).toBe(5);
  });
});

describe('stageForStatus', () => {
  it('moves the stage for scheduled and completed and names the round in the note', () => {
    expect(stageForStatus('SCHEDULED', 1)).toEqual({
      stage: 'INTERVIEW_SCHEDULED',
      note: 'Round 1 scheduled',
    });
    expect(stageForStatus('COMPLETED', 3)).toEqual({
      stage: 'INTERVIEW_COMPLETED',
      note: 'Round 3 completed',
    });
  });

  it('never moves the stage for cancelled or no show', () => {
    expect(stageForStatus('CANCELLED', 2)).toBeNull();
    expect(stageForStatus('NO_SHOW', 2)).toBeNull();
  });
});

describe('revivesInterview', () => {
  it('is true for a new time, or a change to scheduled or completed', () => {
    expect(revivesInterview(true, false, 'SCHEDULED')).toBe(true);
    expect(revivesInterview(true, true, 'CANCELLED')).toBe(true);
    expect(revivesInterview(false, true, 'SCHEDULED')).toBe(true);
    expect(revivesInterview(false, true, 'COMPLETED')).toBe(true);
  });

  it('is false for cancelling, a no show, or an edit that changes neither time nor status', () => {
    expect(revivesInterview(false, true, 'CANCELLED')).toBe(false);
    expect(revivesInterview(false, true, 'NO_SHOW')).toBe(false);
    expect(revivesInterview(false, false, 'SCHEDULED')).toBe(false);
  });
});

describe('lineupWhere (T-1723, T-1764)', () => {
  const range = { gte: new Date('2026-11-10'), lt: new Date('2026-11-11') };
  const status = { in: ['SCHEDULED', 'NO_SHOW', 'COMPLETED'] };
  const today = new Date('2026-11-12');
  // today is after the range: every day in it is past
  const past = { ...DEFAULT_LINEUP_RULE, todayStart: today };
  const noHistory = { ...past, keepHistory: false };
  const futureRule = {
    ...DEFAULT_LINEUP_RULE,
    todayStart: new Date('2026-11-01'),
  };
  const fresh = (r: object) => ({
    OR: [
      { originalScheduledAt: r },
      { originalScheduledAt: null, scheduledAt: r },
    ],
  });

  it('counts Fresh on the original day, even for an interview moved later', () => {
    expect(lineupWhere('FRESH', range, noHistory)).toEqual({
      status,
      ...fresh(range),
    });
  });

  it('counts Rescheduled on the new day, only when moved', () => {
    expect(lineupWhere('RESCHEDULED', range, noHistory)).toEqual({
      status,
      rescheduleCount: { gt: 0 },
      scheduledAt: range,
    });
  });

  it('with no date range, Fresh is every interview and Rescheduled the moved ones', () => {
    expect(lineupWhere('FRESH')).toEqual({ status });
    expect(lineupWhere('RESCHEDULED')).toEqual({
      status,
      rescheduleCount: { gt: 0 },
    });
  });

  it('counts only the chosen statuses (Excel FLOW-032)', () => {
    const rule = { ...noHistory, statuses: ['SCHEDULED'] as const };
    expect(lineupWhere('FRESH', range, rule).status).toEqual({
      in: ['SCHEDULED'],
    });
    const all = {
      ...noHistory,
      statuses: ['SCHEDULED', 'NO_SHOW', 'COMPLETED', 'CANCELLED'] as const,
    };
    expect(lineupWhere('RESCHEDULED', range, all).status).toEqual({
      in: ['SCHEDULED', 'NO_SHOW', 'COMPLETED', 'CANCELLED'],
    });
  });

  it('keeps every status on past days when history is kept', () => {
    expect(lineupWhere('FRESH', range, past)).toEqual({
      OR: [{ status, ...fresh(range) }, fresh(range)],
    });
    expect(lineupWhere('RESCHEDULED', range, past)).toEqual({
      OR: [
        { status, rescheduleCount: { gt: 0 }, scheduledAt: range },
        { rescheduleCount: { gt: 0 }, scheduledAt: range },
      ],
    });
  });

  it('cuts the kept history off at the start of today', () => {
    const mixed = { gte: new Date('2026-11-10'), lt: new Date('2026-11-20') };
    const w = lineupWhere('RESCHEDULED', mixed, past);
    expect(w).toEqual({
      OR: [
        { status, rescheduleCount: { gt: 0 }, scheduledAt: mixed },
        {
          rescheduleCount: { gt: 0 },
          scheduledAt: { gte: mixed.gte, lt: today },
        },
      ],
    });
  });

  it('has no kept history for a range that starts today or later', () => {
    const w = lineupWhere('FRESH', range, futureRule);
    expect(w).toEqual({ status, ...fresh(range) });
    const later = { gte: new Date('2026-11-12'), lt: new Date('2026-11-13') };
    expect(lineupWhere('FRESH', later, past)).toEqual({
      status,
      ...fresh(later),
    });
  });
});

describe('timeFilter', () => {
  // 19:00 UTC on 10 Oct is 00:30 on 11 Oct in India: UTC and India dates differ.
  const now = new Date('2026-10-10T19:00:00Z');

  it('TODAY is the India day of now, soonest first', () => {
    const { where, order } = timeFilter({ when: 'TODAY' }, now);
    expect(where?.gte?.valueOf()).toBe(
      new Date('2026-10-10T18:30:00Z').valueOf(),
    );
    expect(where?.lt?.valueOf()).toBe(
      new Date('2026-10-11T18:30:00Z').valueOf(),
    );
    expect(order).toBe('asc');
  });

  it('UPCOMING is from now, soonest first; PAST is before now, latest first', () => {
    expect(timeFilter({ when: 'UPCOMING' }, now)).toMatchObject({
      where: { gte: now },
      list: { AND: [interviewStartWhere({ gte: now })] },
      order: 'asc',
    });
    expect(timeFilter({ when: 'PAST' }, now)).toMatchObject({
      where: { lt: now },
      list: { AND: [interviewStartWhere({ lt: now })] },
      order: 'desc',
    });
  });

  it('applies from and to as whole India days, and narrows `when`', () => {
    const { where } = timeFilter(
      { when: 'UPCOMING', from: '2026-10-12', to: '2026-10-12' },
      now,
    );
    expect(where?.gte?.valueOf()).toBe(
      new Date('2026-10-11T18:30:00Z').valueOf(),
    );
    expect(where?.lt?.valueOf()).toBe(
      new Date('2026-10-12T18:30:00Z').valueOf(),
    );
  });

  it('has no time filter without when, from or to', () => {
    expect(timeFilter({}, now)).toEqual({
      where: undefined,
      list: undefined,
      order: 'desc',
    });
  });

  it('keeps a day-only round on the current day in Upcoming, not Past, until the day is over (T-2157)', () => {
    // 05:30 UTC on 11 Oct is 11:00 in India; the round is on 11 Oct with no time.
    const midday = new Date('2026-10-11T05:30:00Z');
    const today = {
      scheduledAt: interviewTime('2026-10-11').at,
      timeSet: false,
    };
    const timedEarlier = {
      scheduledAt: new Date('2026-10-11T04:30:00Z'),
      timeSet: true,
    };
    const listOf = (when: 'UPCOMING' | 'PAST' | 'TODAY', at: Date) =>
      timeFilter({ when }, at).list;
    expect(matches(listOf('UPCOMING', midday), today)).toBe(true);
    expect(matches(listOf('PAST', midday), today)).toBe(false);
    expect(matches(listOf('TODAY', midday), today)).toBe(true);
    expect(matches(listOf('PAST', midday), timedEarlier)).toBe(true);
    expect(matches(listOf('UPCOMING', midday), timedEarlier)).toBe(false);
    // Once the India day is over (18:30 UTC), the round is past.
    const dayOver = new Date('2026-10-11T18:31:00Z');
    expect(matches(listOf('PAST', dayOver), today)).toBe(true);
    expect(matches(listOf('UPCOMING', dayOver), today)).toBe(false);
  });
});

/** Whether a row passes a filter built from `AND`, `OR`, `timeSet` and a `scheduledAt` bound. */
function matches(
  where: Prisma.InterviewWhereInput | undefined,
  row: { scheduledAt: Date; timeSet: boolean },
): boolean {
  if (!where) return true;
  const and = where.AND ? [where.AND].flat() : [];
  if (!and.every((w) => matches(w, row))) return false;
  if (where.OR && !where.OR.some((w) => matches(w, row))) return false;
  if (where.timeSet !== undefined && where.timeSet !== row.timeSet) {
    return false;
  }
  const b = (where.scheduledAt ?? {}) as StartBound;
  const t = row.scheduledAt.getTime();
  if (b.gt && !(t > b.gt.getTime())) return false;
  if (b.gte && !(t >= b.gte.getTime())) return false;
  if (b.lt && !(t < b.lt.getTime())) return false;
  if (b.lte && !(t <= b.lte.getTime())) return false;
  return true;
}

describe('interviewStart and interviewStartWhere (T-2157)', () => {
  const dayOnly = {
    scheduledAt: interviewTime('2026-11-25').at,
    timeSet: false,
  };
  const timed = {
    scheduledAt: new Date('2026-11-25T09:30:00.000Z'),
    timeSet: true,
  };

  it('starts a timed round at its time and a day-only round at the end of its India day', () => {
    expect(interviewStart(timed)).toEqual(timed.scheduledAt);
    expect(interviewStart(dayOnly)).toEqual(
      new Date('2026-11-25T18:30:00.000Z'),
    );
  });

  it('filters on that start', () => {
    const noonIndia = new Date('2026-11-25T06:30:00.000Z');
    expect(matches(interviewStartWhere({ lt: noonIndia }), dayOnly)).toBe(
      false,
    );
    expect(
      matches(
        interviewStartWhere({ lte: new Date('2026-11-25T18:30:00.000Z') }),
        dayOnly,
      ),
    ).toBe(true);
    expect(
      matches(
        interviewStartWhere({ gt: new Date('2026-11-25T09:00:00Z') }),
        timed,
      ),
    ).toBe(true);
  });
});

// ---------------------------------------------------------------------------------------------
// create and update: stage side effect, change log, guards (T-305, D-037; T-715).
// ---------------------------------------------------------------------------------------------

const ME = '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e';
const SUBMISSION = '3e5b8c4d-6f70-4b92-9cde-4f5a6b7c8d9e';
const INTERVIEW = '0b2e7d1a-3c4f-4a5b-8c6d-7e8f9a0b1c2d';
/** A Team Lead or Recruiter is someone else than ME, who manages the client of `mock` (T-2516). */
const STAFF = '4a5b6c7d-8e9f-4a0b-9c1d-2e3f4a5b6c7d';
const caller = (role: Role = 'MANAGER') => ({
  agencyId: '00000000-0000-4000-8000-000000000001',
  id: role === 'TL' || role === 'RECRUITER' ? STAFF : ME,
  role,
  name: 'Deepa',
  reportsToId: null,
});
const T0 = new Date('2026-10-20T05:00:00.000Z');
const T1 = new Date('2026-10-22T09:30:00.000Z');

type Status = 'SCHEDULED' | 'COMPLETED' | 'CANCELLED' | 'NO_SHOW';

/** The client of the interview's job as `JOINING_CONFIRMER_CLIENT` reads it: run by ME, or by `managerId`. */
const jobClient = (managerId = ME, onboardingOwner: object | null = null) => ({
  id: 'client-1',
  name: 'Deepa Foods',
  managerId,
  manager: { id: managerId, name: 'Deepa Manager', archivedAt: null },
  onboardingOwner,
  agency: { onboardingOwner: null },
});
const jobOf = (client = jobClient()) => ({
  id: 'req-1',
  code: 2,
  title: 'Cook',
  client,
});

/** An interview row as `INTERVIEW_SELECT` returns it. */
const interviewRow = (
  over: {
    status?: Status;
    scheduledAt?: Date;
    timeSet?: boolean;
    round?: number;
    location?: string | null;
    notes?: string | null;
  } = {},
) => ({
  id: INTERVIEW,
  round: over.round ?? 2,
  scheduledAt: over.scheduledAt ?? T0,
  timeSet: over.timeSet ?? true,
  status: over.status ?? 'SCHEDULED',
  location: over.location ?? null,
  mode: null,
  interviewerName: null,
  notes: over.notes ?? null,
  changes: [],
  submission: {
    id: SUBMISSION,
    requirement: jobOf(),
    joining: null,
    _count: { stageChanges: 0 },
  },
  createdBy: { id: ME, name: 'Deepa' },
  createdAt: new Date('2026-10-01T05:00:00.000Z'),
});

const NOW = new Date('2026-12-01T05:00:00.000Z');

/** The field references `lastNotes` compares with (T-2560). */
const CHANGE_FIELDS = {
  toStatus: 'ref:toStatus',
  toScheduledAt: 'ref:toScheduledAt',
};

/**
 * A Prisma mock where `$transaction` runs the callback with `tx`. `order` records the statements
 * in sequence, so the lock can be shown to come before the reads and writes it protects.
 */
function mock(
  over: {
    submission?: { id: string; stage: string } | null;
    lockedStage?: string;
    lockedStatus?: string | null;
    /** The stage-log row that dropped the candidate, read before a missed round is rebooked (T-2509). */
    drop?: {
      toStatus: string | null;
      note: string | null;
      noteEdits?: { previousNote: string | null }[];
    } | null;
    /** The PENDING drop request a Recruiter's No show raised (T-2509): its note. */
    noShowRequest?: string | null;
    /** Client form details of the candidate that differ from a complete one (T-2540). */
    candidateDetails?: object;
    /** The stage-log row of the move a result made, read before it is taken back (T-2539). */
    resultRow?: object | null;
    requestCancelled?: number;
    /** The latest outcome-log row and the latest other completed round, read to undo a round's outcome (T-2509). */
    latestOutcome?: { toStatus: string | null; note: string | null } | null;
    leftRound?: { round: number; result: string | null } | null;
    /** The rounds still to come a Selected result cancels (T-2560). */
    coming?: { id: string; scheduledAt: Date; timeSet: boolean }[];
    lastRound?: number | null;
    roundTaken?: boolean;
    current?: ReturnType<typeof interviewRow> | null;
    updated?: number;
    /** The submission a No show or result move reads before the transaction (T-2357). */
    pipeline?: {
      stage: string;
      status?: string | null;
      pending?: number;
      /** Who runs the client and owns its onboarding, and whether a joining date is set (T-2516). */
      client?: ReturnType<typeof jobClient>;
      joining?: { id: string } | null;
      /** Moves to Joined in the stage log (T-2541). */
      joinedMoves?: number;
    };
    /** The submission's post-interview outcome the write reads (T-2469). */
    outcome?: string | null;
    /** The client's live required fields and the submission's stored answers `scheduleRound` reads (T-2479). */
    clientFields?: { id: string; label: string; required: boolean }[];
    clientAnswers?: unknown;
    /** When the form was filled; unset = already filled, so the booking writes no time (T-2519). */
    formFilledAt?: Date | null;
  } = {},
) {
  const order: string[] = [];
  const tx = {
    $queryRaw: vi.fn().mockImplementation(async () => {
      order.push('lock');
      return [];
    }),
    submission: {
      findUniqueOrThrow: vi
        .fn()
        .mockImplementation(
          async (args: { select: Record<string, boolean> }) => {
            if (args.select.postInterviewStatus) {
              order.push('read outcome');
              return { postInterviewStatus: over.outcome ?? null };
            }
            order.push('read stage');
            return {
              stage: over.lockedStage ?? 'SCREENING',
              ...(over.lockedStatus === undefined
                ? {}
                : { status: over.lockedStatus }),
              // The client form gate of `scheduleRound` (T-2479).
              clientFieldAnswers: over.clientAnswers ?? null,
              candidate: {
                email: 'deepa@example.com',
                education: 'B.Com',
                experienceMonths: 0,
                dateOfBirth: T0,
                ...over.candidateDetails,
              },
              clientFormFilledAt:
                over.formFilledAt === undefined ? NOW : over.formFilledAt,
              requirement: {
                client: { submissionCustomFields: over.clientFields ?? [] },
              },
            };
          },
        ),
      update: vi.fn().mockResolvedValue({}),
      updateMany: vi
        .fn()
        .mockImplementation(async (args: { data: Record<string, unknown> }) => {
          order.push(
            'postInterviewStatus' in args.data ? 'set outcome' : 'move stage',
          );
          return { count: 1 };
        }),
    },
    submissionPostInterviewChange: {
      findFirst: vi.fn().mockResolvedValue(over.latestOutcome ?? null),
      create: vi.fn().mockImplementation(async () => {
        order.push('outcome log');
        return {};
      }),
    },
    submissionStageChange: {
      findFirst: vi
        .fn()
        .mockResolvedValue(over.drop ? { noteEdits: [], ...over.drop } : null),
      create: vi.fn().mockImplementation(async () => {
        order.push('stage log');
        return {};
      }),
    },
    stageChangeRequest: {
      findFirst: vi
        .fn()
        .mockResolvedValue(
          over.noShowRequest === undefined
            ? null
            : { id: 'REQ-1', statusChanges: [{ note: over.noShowRequest }] },
        ),
      updateMany: vi.fn().mockImplementation(async () => {
        order.push('cancel request');
        return { count: over.requestCancelled ?? 1 };
      }),
    },
    stageRequestStatusChange: { create: vi.fn().mockResolvedValue({}) },
    // The joining's status days follow the stage (T-2061); no joining here.
    joining: { updateMany: vi.fn().mockResolvedValue({ count: 0 }) },
    interview: {
      aggregate: vi.fn().mockImplementation(async () => {
        order.push('last round');
        return { _max: { round: over.lastRound ?? null } };
      }),
      findFirst: vi
        .fn()
        .mockResolvedValue(
          over.roundTaken ? { id: 'other' } : (over.leftRound ?? null),
        ),
      findMany: vi.fn().mockResolvedValue(over.coming ?? []),
      create: vi.fn().mockImplementation(async () => {
        order.push('create interview');
        return { id: INTERVIEW };
      }),
      updateMany: vi.fn().mockImplementation(async () => {
        order.push('update interview');
        return { count: over.updated ?? 1 };
      }),
    },
    interviewChange: {
      create: vi.fn().mockImplementation(async () => {
        order.push('change log');
        return {};
      }),
    },
  };
  const prisma = {
    submission: {
      findFirst: vi
        .fn()
        .mockResolvedValue(
          over.submission === undefined
            ? { id: SUBMISSION, stage: 'SCREENING' }
            : over.submission,
        ),
      // The client forms the caller may fill, read with each response (T-2509).
      findMany: vi.fn().mockResolvedValue([]),
      findUniqueOrThrow: vi.fn().mockResolvedValue({
        stage: over.pipeline?.stage ?? 'SCREENING',
        status: over.pipeline?.status ?? null,
        candidate: { name: 'Deepa' },
        _count: { stageChanges: over.pipeline?.joinedMoves ?? 0 },
        joining: over.pipeline?.joining ?? null,
        requirement: { client: over.pipeline?.client ?? jobClient() },
        stageRequests: Array.from(
          { length: over.pipeline?.pending ?? 0 },
          (_, i) => ({ id: `request-${i}` }),
        ),
      }),
    },
    interview: {
      findFirst: vi
        .fn()
        .mockResolvedValue(
          over.current === undefined ? interviewRow() : over.current,
        ),
    },
    submissionStageChange: {
      findFirst: vi
        .fn()
        .mockResolvedValue(
          over.resultRow ? { noteEdits: [], ...over.resultRow } : null,
        ),
    },
    // The read back after a write takes the latest change note (T-2468).
    interviewChange: {
      findMany: vi.fn().mockResolvedValue([]),
      fields: CHANGE_FIELDS,
    },
    // and the latest post-interview note (T-2469).
    submissionPostInterviewChange: { findMany: vi.fn().mockResolvedValue([]) },
    $transaction: vi
      .fn()
      .mockImplementation(async (fn: (t: typeof tx) => Promise<unknown>) =>
        fn(tx),
      ),
  };
  return { prisma, tx, order };
}

const service = (prisma: object) =>
  new InterviewsService(
    prisma as unknown as PrismaService,
    {
      get: vi
        .fn()
        .mockImplementation(async (key: string) =>
          key === 'interviews.lineupStatuses' ? 'open' : true,
        ),
    } as unknown as AppSettingsService,
    { send: vi.fn() } as unknown as SelectedConfirmationService,
  );

/** The rule `service` reads: the 'open' setting (Scheduled and No show), history kept. */
const OPEN_RULE = { ...DEFAULT_LINEUP_RULE, statuses: LINEUP_STATUS_SETS.open };

type CreateDto = Parameters<InterviewsService['create']>[1];
type UpdateDto = Parameters<InterviewsService['update']>[2];
const createDto = (over: Partial<CreateDto> = {}) =>
  ({
    submissionId: SUBMISSION,
    scheduledAt: T0.toISOString(),
    ...over,
  }) as CreateDto;
// A move to another time needs a reason and who asked (T-1751), so a helper dto that moves has both;
// an outcome status (T-1714) or a details edit (T-1710) needs a reason too, so such a helper dto has a note.
const updateDto = (over: Partial<UpdateDto> = {}) =>
  (over.scheduledAt && over.scheduledAt !== T0.toISOString()
    ? { note: 'Asked', rescheduleSide: 'CANDIDATE', ...over }
    : (over.status && over.status !== 'SCHEDULED') ||
        over.location !== undefined ||
        over.interviewerName !== undefined ||
        over.notes !== undefined
      ? { note: 'Noted', ...over }
      : over) as UpdateDto;
/** The detail columns of a change-log row that edited no detail (T-1710). */
const NO_DETAILS = {
  changedDetails: [],
  fromLocation: null,
  toLocation: null,
  fromInterviewerName: null,
  toInterviewerName: null,
  fromNotes: null,
  toNotes: null,
  fromMode: null,
  toMode: null,
};

describe('InterviewsService.create', () => {
  it('is 404 for a candidate outside the scope, looked up under the caller scope and the live rule', async () => {
    const { prisma } = mock({ submission: null });
    await expect(
      service(prisma).create(caller('RECRUITER'), createDto()),
    ).rejects.toThrow(new NotFoundException(NO_SUBMISSION));
    expect(prisma.submission.findFirst.mock.calls[0]?.[0].where.AND).toEqual([
      { id: SUBMISSION },
      submissionWriteScope(caller('RECRUITER')),
      LIVE_SUBMISSION,
    ]);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it.each([
    ['TL', [STAFF], true],
    ['RECRUITER', [STAFF], true],
    ['TL', [], false],
    ['RECRUITER', ['someone'], false],
  ] as const)(
    'books a round on a vendor’s candidate for a %s with %j on the job: %s (T-2518, D-22518)',
    async (role, team, books) => {
      const { prisma, tx } = mock({});
      const found = await prisma.submission.findFirst();
      prisma.submission.findFirst
        .mockReset()
        .mockImplementation((args: { where: unknown }) =>
          Promise.resolve(
            matchesRow(args.where, {
              id: SUBMISSION,
              archivedAt: null,
              ownerId: 'other',
              // Their recruiter reports to the caller: a TL's team alone does not open it.
              owner: { id: 'other', reportsToId: STAFF },
              candidate: { archivedAt: null, vendorId: 'v1' },
              requirement: {
                archivedAt: null,
                assignments: team.map((userId) => ({ userId })),
                covers: [],
                client: { agencyId: caller(role).agencyId, managerId: 'mgr' },
              },
            })
              ? found
              : null,
          ),
        );
      const run = service(prisma).create(caller(role), createDto());
      if (books) {
        await run;
        expect(tx.interview.create).toHaveBeenCalledTimes(1);
      } else {
        await expect(run).rejects.toThrow(new NotFoundException(NO_SUBMISSION));
        expect(prisma.$transaction).not.toHaveBeenCalled();
      }
    },
  );

  it('refuses a dropped candidate before opening a transaction', async () => {
    const { prisma } = mock({
      submission: { id: SUBMISSION, stage: 'DROPPED' },
    });
    await expect(service(prisma).create(caller(), createDto())).rejects.toThrow(
      new BadRequestException(DROPPED),
    );
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('refuses when a drop committed after the read, seen under the lock, and writes nothing', async () => {
    const { prisma, tx } = mock({ lockedStage: 'DROPPED' });
    await expect(service(prisma).create(caller(), createDto())).rejects.toThrow(
      new BadRequestException(DROPPED),
    );
    expect(tx.interview.create).not.toHaveBeenCalled();
    expect(tx.submission.updateMany).not.toHaveBeenCalled();
  });

  describe('the client form gate (T-2479, D-22479)', () => {
    const required = (id: string, label: string) => ({
      id,
      label,
      required: true,
    });

    it('is 409 with the missing field ids while a required client question has no stored answer, and writes nothing', async () => {
      const { prisma, tx } = mock({
        clientFields: [required('f1', 'Shift'), required('f2', 'Notice')],
        clientAnswers: [
          { fieldId: 'f2', label: 'Notice', type: 'TEXT', value: '30 days' },
        ],
      });
      const error = await service(prisma)
        .create(caller(), createDto())
        .catch((e: unknown) => e);
      expect(error).toBeInstanceOf(ConflictException);
      expect((error as ConflictException).getResponse()).toEqual({
        statusCode: 409,
        message:
          'This client needs "Shift" before an interview can be booked. Fill in the client form.',
        error: 'Conflict',
        code: CLIENT_FIELDS_REQUIRED_FOR_INTERVIEW,
        fieldIds: ['f1'],
        details: [],
      });
      expect(tx.interview.create).not.toHaveBeenCalled();
      expect(tx.submission.updateMany).not.toHaveBeenCalled();
    });

    it('is 409 naming the candidate details still blank, at a client that asks nothing too (T-2540)', async () => {
      const { prisma, tx } = mock({
        candidateDetails: { email: null, dateOfBirth: null },
      });
      const error = await service(prisma)
        .create(caller(), createDto())
        .catch((e: unknown) => e);
      expect((error as ConflictException).getResponse()).toMatchObject({
        message:
          "The client form needs the candidate's email and date of birth. Fill it in before the interview.",
        code: CLIENT_FIELDS_REQUIRED_FOR_INTERVIEW,
        fieldIds: [],
        details: ['email', 'dateOfBirth'],
      });
      expect(tx.interview.create).not.toHaveBeenCalled();
    });

    it('reads every live field of the client under the row lock', async () => {
      const { prisma, tx, order } = mock();
      await service(prisma).create(caller(), createDto());
      expect(order.slice(0, 2)).toEqual(['lock', 'read stage']);
      const select = tx.submission.findUniqueOrThrow.mock.calls[0]?.[0].select;
      expect(select.clientFieldAnswers).toBe(true);
      expect(
        select.requirement.select.client.select.submissionCustomFields.where,
      ).toEqual({ archivedAt: null });
    });

    it('books once every required question is answered', async () => {
      const { prisma, tx } = mock({
        clientFields: [required('f1', 'Shift')],
        clientAnswers: [
          { fieldId: 'f1', label: 'Shift', type: 'TEXT', value: 'Day' },
        ],
      });
      await service(prisma).create(caller(), createDto());
      expect(tx.interview.create).toHaveBeenCalledTimes(1);
    });

    it('books for a client with no form fields and counts its form as filled now (T-2519)', async () => {
      const { prisma, tx } = mock({ clientFields: [], formFilledAt: null });
      await service(prisma).create(caller(), createDto());
      expect(tx.interview.create).toHaveBeenCalledTimes(1);
      expect(tx.submission.update).toHaveBeenCalledWith({
        where: { id: SUBMISSION },
        data: { clientFormFilledAt: expect.any(Date) },
      });
    });

    it('keeps the first filled time on a later booking at a client with no form fields (T-2519)', async () => {
      const { prisma, tx } = mock({ clientFields: [], formFilledAt: NOW });
      await service(prisma).create(caller(), createDto());
      expect(tx.submission.update).not.toHaveBeenCalled();
    });

    it('is 409 naming every question while all are optional and none is answered, and writes nothing (T-2519)', async () => {
      const optional = (id: string, label: string) => ({
        ...required(id, label),
        required: false,
      });
      const { prisma, tx } = mock({
        clientFields: [optional('f1', 'Shift'), optional('f2', 'Notice')],
        formFilledAt: null,
      });
      const error = await service(prisma)
        .create(caller(), createDto())
        .catch((e: unknown) => e);
      expect((error as ConflictException).getResponse()).toEqual({
        statusCode: 409,
        message:
          'The client form has no answers yet. Fill it in before an interview can be booked.',
        error: 'Conflict',
        code: CLIENT_FIELDS_REQUIRED_FOR_INTERVIEW,
        fieldIds: ['f1', 'f2'],
        details: [],
      });
      expect(tx.interview.create).not.toHaveBeenCalled();
      expect(tx.submission.update).not.toHaveBeenCalled();
    });

    it('books once one of the optional questions is answered (T-2519)', async () => {
      const { prisma, tx } = mock({
        clientFields: [
          { ...required('f1', 'Shift'), required: false },
          { ...required('f2', 'Notice'), required: false },
        ],
        clientAnswers: [
          { fieldId: 'f2', label: 'Notice', type: 'TEXT', value: '30 days' },
        ],
      });
      await service(prisma).create(caller(), createDto());
      expect(tx.interview.create).toHaveBeenCalledTimes(1);
      expect(tx.submission.update).not.toHaveBeenCalled();
    });

    it('counts a blank stored answer as missing', async () => {
      const { prisma, tx } = mock({
        clientFields: [required('f1', 'Shift')],
        clientAnswers: [
          { fieldId: 'f1', label: 'Shift', type: 'TEXT', value: ' ' },
        ],
      });
      await expect(
        service(prisma).create(caller(), createDto()),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(tx.interview.create).not.toHaveBeenCalled();
    });
  });

  it('locks the submission row first, then picks the round, writes, and moves the stage', async () => {
    const { prisma, order } = mock({ lastRound: 1 });
    await service(prisma).create(caller(), createDto());
    expect(order).toEqual([
      'lock',
      'read stage',
      'last round',
      'create interview',
      'read stage', // advanceStage reads the stage again inside the transaction
      'read stage', // moveStage reads the status it guards on (T-1904)
      'move stage',
      'stage log',
    ]);
  });

  it('gives the first interview round 1, and later ones one past the last round', async () => {
    const first = mock({ lastRound: null });
    await service(first.prisma).create(caller(), createDto());
    expect(first.tx.interview.create.mock.calls[0]?.[0].data.round).toBe(1);

    const later = mock({ lastRound: 4 });
    await service(later.prisma).create(caller(), createDto());
    expect(later.tx.interview.create.mock.calls[0]?.[0].data.round).toBe(5);
    // A defaulted round needs no "taken" check: the lock makes max + 1 safe.
    expect(later.tx.interview.findFirst).not.toHaveBeenCalled();
  });

  it('uses a round the caller names when it is free', async () => {
    const { prisma, tx } = mock({ lastRound: 1 });
    await service(prisma).create(caller(), createDto({ round: 3 }));
    expect(tx.interview.findFirst).toHaveBeenCalledWith({
      where: { submissionId: SUBMISSION, round: 3 },
      select: { id: true },
    });
    expect(tx.interview.create.mock.calls[0]?.[0].data.round).toBe(3);
  });

  it('is 409 for a round that already exists, and writes nothing', async () => {
    const { prisma, tx } = mock({ roundTaken: true });
    await expect(
      service(prisma).create(caller(), createDto({ round: 2 })),
    ).rejects.toThrow(new ConflictException(roundTaken(2)));
    expect(tx.interview.create).not.toHaveBeenCalled();
    expect(tx.submission.updateMany).not.toHaveBeenCalled();
  });

  it('writes the first interview_changes row in the same create, from nothing to Scheduled', async () => {
    const { prisma, tx } = mock();
    await service(prisma).create(
      caller(),
      createDto({ scheduledAt: T1.toISOString() }),
    );
    const data = tx.interview.create.mock.calls[0]?.[0].data;
    expect(data.changes).toEqual({
      create: {
        fromScheduledAt: null,
        toScheduledAt: T1,
        toTimeSet: true,
        fromStatus: null,
        toStatus: 'SCHEDULED',
        changedById: ME,
      },
    });
    expect(data.scheduledAt).toEqual(T1);
  });

  it('tells the line that a round was scheduled, in the create transaction, by the caller (T-2452)', async () => {
    vi.mocked(notifyInterviewScheduled).mockClear();
    const { prisma, tx } = mock();
    await service(prisma).create(
      caller(),
      createDto({ scheduledAt: T1.toISOString() }),
    );
    expect(notifyInterviewScheduled).toHaveBeenCalledTimes(1);
    expect(notifyInterviewScheduled).toHaveBeenCalledWith(tx, ME, {
      submissionId: expect.any(String),
      scheduledAt: T1,
    });
  });

  it('marks the first change row of a day-only interview as having no time (T-2241)', async () => {
    const { prisma, tx } = mock();
    await service(prisma).create(
      caller(),
      createDto({ scheduledAt: '2026-11-25' }),
    );
    const data = tx.interview.create.mock.calls[0]?.[0].data;
    expect(data.timeSet).toBe(false);
    expect(data.changes.create).toMatchObject({
      toScheduledAt: new Date('2026-11-24T18:30:00.000Z'),
      toTimeSet: false,
    });
  });

  it('sets the creator from the session, not from the body', async () => {
    const { prisma, tx } = mock();
    await service(prisma).create(caller(), {
      ...createDto(),
      createdById: 'someone-else',
    } as CreateDto);
    expect(tx.interview.create.mock.calls[0]?.[0].data.createdById).toBe(ME);
  });

  it('moves a candidate in Screening to Interview scheduled, with the round in the log note', async () => {
    const { prisma, tx } = mock({ lastRound: 1, lockedStage: 'SCREENING' });
    await service(prisma).create(caller(), createDto());
    expect(tx.submission.updateMany).toHaveBeenCalledWith({
      where: { id: SUBMISSION, stage: 'SCREENING' },
      data: {
        stage: 'INTERVIEW_SCHEDULED',
        status: null,
        customStageId: null,
        rejectionReasonId: null,
      },
    });
    expect(tx.submissionStageChange.create).toHaveBeenCalledWith({
      data: {
        submissionId: SUBMISSION,
        fromStage: 'SCREENING',
        toStage: 'INTERVIEW_SCHEDULED',
        toStatus: null,
        toCustomStageId: null,
        changedById: ME,
        note: 'Round 2 scheduled',
      },
    });
  });

  it.each(['INTERVIEW_COMPLETED', 'SELECTED', 'JOINED'])(
    'leaves a candidate at %s where they are: scheduling another round never moves a stage backward',
    async (stage) => {
      const { prisma, tx } = mock({ lockedStage: stage });
      await service(prisma).create(caller(), createDto());
      expect(tx.interview.create).toHaveBeenCalledTimes(1);
      expect(tx.submission.updateMany).not.toHaveBeenCalled();
      expect(tx.submissionStageChange.create).not.toHaveBeenCalled();
    },
  );

  it('allows a time in the past (back-filling an interview that already happened)', async () => {
    const { prisma, tx } = mock();
    await service(prisma).create(
      caller(),
      createDto({ scheduledAt: '2020-01-01T05:00:00.000Z' }),
    );
    expect(tx.interview.create.mock.calls[0]?.[0].data.scheduledAt).toEqual(
      new Date('2020-01-01T05:00:00.000Z'),
    );
  });

  it('records the first scheduled time as the original (T-1723)', async () => {
    const { prisma, tx } = mock();
    await service(prisma).create(caller(), createDto());
    expect(
      tx.interview.create.mock.calls[0]?.[0].data.originalScheduledAt,
    ).toEqual(T0);
  });

  it('returns the interview as the caller sees it', async () => {
    const { prisma } = mock();
    const result = await service(prisma).create(caller(), createDto());
    expect(result).toMatchObject({
      id: INTERVIEW,
      round: 2,
      status: 'SCHEDULED',
      scheduledAt: T0.toISOString(),
    });
  });
});

describe('InterviewsService.update: reading', () => {
  it('is 404 outside the scope or for a dropped-off board, looked up under interviewWriteScope', async () => {
    const { prisma } = mock({ current: null });
    await expect(
      service(prisma).update(
        caller('RECRUITER'),
        INTERVIEW,
        updateDto({ notes: 'x' }),
      ),
    ).rejects.toThrow(new NotFoundException('This interview was not found.'));
    expect(prisma.interview.findFirst.mock.calls[0]?.[0].where.AND).toEqual([
      { id: INTERVIEW },
      interviewWriteScope(caller('RECRUITER')),
      { submission: LIVE_SUBMISSION },
    ]);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });
});

describe('InterviewsService.update: a new time', () => {
  it('reschedules, logs from and to, and tries to advance the stage to Interview scheduled', async () => {
    const { prisma, tx, order } = mock({ lockedStage: 'SCREENING' });
    await service(prisma).update(
      caller(),
      INTERVIEW,
      updateDto({ scheduledAt: T1.toISOString(), note: 'Candidate asked' }),
    );
    expect(tx.interview.updateMany).toHaveBeenCalledWith({
      // Guarded on the time and status that were read, so a racing change is a 409.
      where: {
        id: INTERVIEW,
        scheduledAt: T0,
        timeSet: true,
        status: 'SCHEDULED',
      },
      data: expect.objectContaining({ scheduledAt: T1, status: 'SCHEDULED' }),
    });
    expect(tx.interviewChange.create).toHaveBeenCalledWith({
      data: {
        interviewId: INTERVIEW,
        fromScheduledAt: T0,
        toScheduledAt: T1,
        fromTimeSet: true,
        toTimeSet: true,
        fromStatus: 'SCHEDULED',
        toStatus: 'SCHEDULED',
        changedById: ME,
        note: 'Candidate asked',
        rescheduleSide: 'CANDIDATE',
        result: null,
        ...NO_DETAILS,
      },
    });
    expect(tx.submissionStageChange.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        toStage: 'INTERVIEW_SCHEDULED',
        note: 'Round 2 scheduled',
        changedById: ME,
      }),
    });
    // The submission row is locked before the interview is changed.
    expect(order.indexOf('lock')).toBeLessThan(
      order.indexOf('update interview'),
    );
    expect(order.indexOf('update interview')).toBeLessThan(
      order.indexOf('change log'),
    );
  });

  it('keeps the original time on a reschedule and never sends one when not moved (T-1723)', async () => {
    const moved = mock();
    await service(moved.prisma).update(
      caller(),
      INTERVIEW,
      updateDto({ scheduledAt: T1.toISOString() }),
    );
    expect(moved.tx.interview.updateMany.mock.calls[0]?.[0].data).toMatchObject(
      {
        originalScheduledAt: expect.any(Date),
        rescheduleCount: { increment: 1 },
      },
    );
    const same = mock();
    await service(same.prisma).update(
      caller(),
      INTERVIEW,
      updateDto({ location: 'Pune office' }),
    );
    expect(
      same.tx.interview.updateMany.mock.calls[0]?.[0].data,
    ).not.toHaveProperty('originalScheduledAt');
  });

  it('logs the new date, the old date and the reason on a reschedule (T-1723, Excel FLOW-033)', async () => {
    const { prisma, tx } = mock();
    await service(prisma).update(
      caller(),
      INTERVIEW,
      updateDto({ scheduledAt: T1.toISOString(), note: 'Client asked' }),
    );
    expect(tx.interviewChange.create.mock.calls[0]?.[0].data).toMatchObject({
      fromScheduledAt: T0,
      toScheduledAt: T1,
      note: 'Client asked',
    });
  });

  it('refuses a move without a reason or without who asked, and writes nothing (T-1751)', async () => {
    for (const [body, message] of [
      [{ scheduledAt: T1.toISOString() }, REASON_REQUIRED],
      [{ scheduledAt: T1.toISOString(), note: '   ' }, REASON_REQUIRED],
      [{ scheduledAt: T1.toISOString(), note: 'Panel busy' }, SIDE_REQUIRED],
    ] as const) {
      const { prisma, tx } = mock();
      await expect(
        service(prisma).update(caller(), INTERVIEW, body as UpdateDto),
      ).rejects.toThrow(message);
      expect(tx.interview.updateMany).not.toHaveBeenCalled();
    }
  });

  it('stores who asked on the interview and the log row, and nothing for a status change (T-1751)', async () => {
    const moved = mock();
    await service(moved.prisma).update(
      caller(),
      INTERVIEW,
      updateDto({
        scheduledAt: T1.toISOString(),
        note: 'Panel busy',
        rescheduleSide: 'CLIENT',
      }),
    );
    expect(moved.tx.interview.updateMany.mock.calls[0]?.[0].data).toMatchObject(
      { rescheduleSide: 'CLIENT' },
    );
    expect(
      moved.tx.interviewChange.create.mock.calls[0]?.[0].data,
    ).toMatchObject({ rescheduleSide: 'CLIENT', note: 'Panel busy' });
    const status = mock();
    await service(status.prisma).update(
      caller(),
      INTERVIEW,
      updateDto({ status: 'NO_SHOW' }),
    );
    expect(
      status.tx.interviewChange.create.mock.calls[0]?.[0].data.rescheduleSide,
    ).toBeNull();
    expect(
      status.tx.interview.updateMany.mock.calls[0]?.[0].data,
    ).not.toHaveProperty('rescheduleSide', expect.anything());
  });

  it('refuses a side given without a move (T-1751)', async () => {
    const { prisma, tx } = mock();
    await expect(
      service(prisma).update(
        caller(),
        INTERVIEW,
        updateDto({ rescheduleSide: 'CLIENT', location: 'Pune' }),
      ),
    ).rejects.toThrow(SIDE_WITHOUT_MOVE);
    expect(tx.interview.updateMany).not.toHaveBeenCalled();
  });

  it('takes the person who changed it from the session', async () => {
    const { prisma, tx } = mock();
    await service(prisma).update(
      {
        agencyId: '00000000-0000-4000-8000-000000000001',
        id: '11111111-2222-4333-8444-555555555555',
        role: 'TL',
        name: 'Deepa',
        reportsToId: null,
      },
      INTERVIEW,
      updateDto({ scheduledAt: T1.toISOString() }),
    );
    expect(tx.interviewChange.create.mock.calls[0]?.[0].data.changedById).toBe(
      '11111111-2222-4333-8444-555555555555',
    );
  });

  it('treats the same instant as no move: no lock, no stage move, only the details logged', async () => {
    const { prisma, tx } = mock();
    await service(prisma).update(
      caller(),
      INTERVIEW,
      updateDto({ scheduledAt: T0.toISOString(), location: 'Pune office' }),
    );
    expect(tx.$queryRaw).not.toHaveBeenCalled();
    expect(tx.interviewChange.create.mock.calls[0]?.[0].data).toMatchObject({
      toScheduledAt: T0,
      rescheduleSide: null,
      changedDetails: ['LOCATION'],
    });
    expect(tx.submission.updateMany).not.toHaveBeenCalled();
    expect(tx.interview.updateMany).toHaveBeenCalledTimes(1);
  });

  it('re-opens a cancelled interview moved to a new time as Scheduled', async () => {
    const { prisma, tx } = mock({
      current: interviewRow({ status: 'CANCELLED' }),
    });
    await service(prisma).update(
      caller(),
      INTERVIEW,
      updateDto({ scheduledAt: T1.toISOString() }),
    );
    expect(tx.interview.updateMany.mock.calls[0]?.[0].data.status).toBe(
      'SCHEDULED',
    );
    expect(tx.interviewChange.create.mock.calls[0]?.[0].data).toMatchObject({
      fromStatus: 'CANCELLED',
      toStatus: 'SCHEDULED',
    });
  });

  it('re-opens a no-show interview moved to a new time as Scheduled', async () => {
    const { prisma, tx } = mock({
      current: interviewRow({ status: 'NO_SHOW' }),
    });
    await service(prisma).update(
      caller(),
      INTERVIEW,
      updateDto({ scheduledAt: T1.toISOString() }),
    );
    expect(tx.interview.updateMany.mock.calls[0]?.[0].data.status).toBe(
      'SCHEDULED',
    );
  });

  it('refuses to move a completed interview to another time without setting it back to scheduled', async () => {
    const { prisma, tx } = mock({
      current: interviewRow({ status: 'COMPLETED' }),
    });
    await expect(
      service(prisma).update(
        caller(),
        INTERVIEW,
        updateDto({ scheduledAt: T1.toISOString() }),
      ),
    ).rejects.toThrow(new BadRequestException(COMPLETED_FIRST));
    expect(prisma.$transaction).not.toHaveBeenCalled();
    expect(tx.interview.updateMany).not.toHaveBeenCalled();
  });

  it('refuses to move a completed interview when the same request names Completed again', async () => {
    const { prisma, tx } = mock({
      current: interviewRow({ status: 'COMPLETED' }),
    });
    await expect(
      service(prisma).update(
        caller(),
        INTERVIEW,
        updateDto({ scheduledAt: T1.toISOString(), status: 'COMPLETED' }),
      ),
    ).rejects.toThrow(new BadRequestException(COMPLETED_FIRST));
    expect(prisma.$transaction).not.toHaveBeenCalled();
    expect(tx.interview.updateMany).not.toHaveBeenCalled();
    expect(tx.interviewChange.create).not.toHaveBeenCalled();
  });

  it('lets a completed interview move when the same request sets it back to scheduled', async () => {
    const { prisma, tx } = mock({
      current: interviewRow({ status: 'COMPLETED' }),
    });
    await service(prisma).update(
      caller(),
      INTERVIEW,
      updateDto({ scheduledAt: T1.toISOString(), status: 'SCHEDULED' }),
    );
    expect(tx.interview.updateMany.mock.calls[0]?.[0].data).toMatchObject({
      scheduledAt: T1,
      status: 'SCHEDULED',
    });
    expect(tx.interviewChange.create.mock.calls[0]?.[0].data).toMatchObject({
      fromStatus: 'COMPLETED',
      toStatus: 'SCHEDULED',
    });
  });
});

describe('InterviewsService.update: a new status', () => {
  it('Completed logs the change and advances the candidate to Interview completed', async () => {
    const { prisma, tx } = mock({
      lockedStage: 'INTERVIEW_SCHEDULED',
      current: interviewRow({ round: 3 }),
    });
    await service(prisma).update(
      caller(),
      INTERVIEW,
      updateDto({ status: 'COMPLETED' }),
    );
    expect(tx.interviewChange.create.mock.calls[0]?.[0].data).toMatchObject({
      fromScheduledAt: T0,
      toScheduledAt: T0,
      fromStatus: 'SCHEDULED',
      toStatus: 'COMPLETED',
    });
    expect(tx.submissionStageChange.create).toHaveBeenCalledWith({
      data: {
        submissionId: SUBMISSION,
        fromStage: 'INTERVIEW_SCHEDULED',
        toStage: 'INTERVIEW_COMPLETED',
        toStatus: null,
        toCustomStageId: null,
        changedById: ME,
        note: 'Round 3 completed',
      },
    });
  });

  it.each(['CANCELLED', 'NO_SHOW'] as const)(
    '%s logs the change but leaves the stage alone (No show: candidate not in an interview stage), and needs no lock',
    async (status) => {
      const { prisma, tx } = mock();
      await service(prisma).update(caller(), INTERVIEW, updateDto({ status }));
      expect(tx.interviewChange.create.mock.calls[0]?.[0].data).toMatchObject({
        fromStatus: 'SCHEDULED',
        toStatus: status,
      });
      expect(tx.$queryRaw).not.toHaveBeenCalled();
      expect(tx.submission.findUniqueOrThrow).not.toHaveBeenCalled();
      expect(tx.submission.updateMany).not.toHaveBeenCalled();
    },
  );

  it.each(['COMPLETED', 'NO_SHOW', 'CANCELLED'] as const)(
    'refuses %s without a reason and writes nothing (T-1714)',
    async (status) => {
      for (const note of [undefined, null, '  ']) {
        const { prisma, tx } = mock();
        await expect(
          service(prisma).update(caller(), INTERVIEW, {
            status,
            note,
          } as UpdateDto),
        ).rejects.toThrow(new BadRequestException(OUTCOME_REASON_REQUIRED));
        expect(tx.interview.updateMany).not.toHaveBeenCalled();
      }
    },
  );

  it('refuses a details edit without a reason and writes nothing (T-1710)', async () => {
    const { prisma, tx } = mock();
    await expect(
      service(prisma).update(caller(), INTERVIEW, {
        location: 'Pune',
      } as UpdateDto),
    ).rejects.toThrow(new BadRequestException(DETAILS_REASON_REQUIRED));
    expect(tx.interview.updateMany).not.toHaveBeenCalled();
  });

  it('keeps the outcome reason on the log row (T-1714)', async () => {
    const { prisma, tx } = mock();
    await service(prisma).update(caller(), INTERVIEW, {
      status: 'NO_SHOW',
      note: 'Phone switched off',
    } as UpdateDto);
    expect(tx.interviewChange.create.mock.calls[0]?.[0].data).toMatchObject({
      toStatus: 'NO_SHOW',
      note: 'Phone switched off',
    });
  });

  it('a status that did not change moves no stage; only the edited notes are logged', async () => {
    const { prisma, tx } = mock();
    await service(prisma).update(
      caller(),
      INTERVIEW,
      updateDto({ status: 'SCHEDULED', notes: 'Bring ID' }),
    );
    expect(tx.interviewChange.create.mock.calls[0]?.[0].data).toMatchObject({
      fromStatus: 'SCHEDULED',
      toStatus: 'SCHEDULED',
      changedDetails: ['NOTES'],
      fromNotes: null,
      toNotes: 'Bring ID',
    });
    expect(tx.submission.updateMany).not.toHaveBeenCalled();
    expect(tx.interview.updateMany.mock.calls[0]?.[0].data.notes).toBe(
      'Bring ID',
    );
  });

  it('setting Scheduled again on a candidate already past it does not move the stage backward', async () => {
    const { prisma, tx } = mock({
      lockedStage: 'SELECTED',
      current: interviewRow({ status: 'COMPLETED' }),
    });
    await service(prisma).update(
      caller(),
      INTERVIEW,
      updateDto({ status: 'SCHEDULED' }),
    );
    expect(tx.interviewChange.create).toHaveBeenCalledTimes(1);
    expect(tx.submission.updateMany).not.toHaveBeenCalled();
    expect(tx.submissionStageChange.create).not.toHaveBeenCalled();
  });
});

describe('noShowRecorded and NO_SHOW_DROPS_FROM (T-2357)', () => {
  it('is true only for a status change to No show without a new time', () => {
    expect(noShowRecorded(false, true, 'NO_SHOW')).toBe(true);
    expect(noShowRecorded(true, true, 'NO_SHOW')).toBe(false);
    expect(noShowRecorded(false, false, 'NO_SHOW')).toBe(false);
    for (const status of ['SCHEDULED', 'COMPLETED', 'CANCELLED'] as const) {
      expect(noShowRecorded(false, true, status)).toBe(false);
    }
  });

  it('drops only from the interview stages', () => {
    expect([...NO_SHOW_DROPS_FROM]).toEqual([
      'INTERVIEW_SCHEDULED',
      'INTERVIEW_COMPLETED',
    ]);
  });
});

describe('InterviewsService.update: No show moves the candidate (T-2357, D-22357)', () => {
  beforeEach(() => {
    vi.mocked(assertMoveAllowed).mockReset().mockResolvedValue(undefined);
    vi.mocked(assertOutcomeDecider).mockReset().mockResolvedValue(undefined);
    vi.mocked(changeStage).mockReset().mockResolvedValue(undefined);
    vi.mocked(raiseStageRequest).mockReset().mockResolvedValue('request-1');
  });

  const noShow = (note: string | null | undefined = 'Phone switched off') =>
    ({ status: 'NO_SHOW', note }) as UpdateDto;

  it.each(['BOSS', 'MANAGER'] as const)(
    'a %s records No show: Dropped / No show with the reason in the stage log, after the change row',
    async (role) => {
      const { prisma, tx, order } = mock({
        current: interviewRow({ round: 2 }),
        pipeline: { stage: 'INTERVIEW_SCHEDULED' },
      });
      vi.mocked(changeStage).mockImplementation(async () => {
        order.push('change stage');
      });
      await service(prisma).update(caller(role), INTERVIEW, noShow());
      expect(prisma.submission.findUniqueOrThrow).toHaveBeenCalledWith({
        where: { id: SUBMISSION },
        select: expect.objectContaining({
          stage: true,
          status: true,
          stageRequests: { where: { status: 'PENDING' }, select: { id: true } },
        }),
      });
      expect(assertMoveAllowed).toHaveBeenCalledWith(prisma, {
        submissionId: SUBMISSION,
        from: 'INTERVIEW_SCHEDULED',
        to: 'DROPPED',
        note: 'Phone switched off',
      });
      expect(assertOutcomeDecider).toHaveBeenCalledWith(prisma, caller(role), {
        submissionId: SUBMISSION,
        from: 'INTERVIEW_SCHEDULED',
        to: 'DROPPED',
      });
      expect(tx.interviewChange.create.mock.calls[0]?.[0].data).toMatchObject({
        fromStatus: 'SCHEDULED',
        toStatus: 'NO_SHOW',
        note: 'Phone switched off',
        rescheduleSide: null,
        result: null,
      });
      expect(changeStage).toHaveBeenCalledWith(tx, {
        submissionId: SUBMISSION,
        from: 'INTERVIEW_SCHEDULED',
        to: 'DROPPED',
        status: 'NO_SHOW',
        note: 'Round 2: Not attended. Phone switched off',
        changedById: ME,
      });
      expect(raiseStageRequest).not.toHaveBeenCalled();
      // No revive lock: a No show never needs the dropped check.
      expect(tx.$queryRaw).not.toHaveBeenCalled();
      expect(order.indexOf('change log')).toBeLessThan(
        order.indexOf('change stage'),
      );
    },
  );

  it('drops a candidate at Interview completed (a later round missed)', async () => {
    const { prisma, tx } = mock({
      current: interviewRow({ round: 3 }),
      pipeline: { stage: 'INTERVIEW_COMPLETED', status: 'SELECTED_HOLD' },
    });
    await service(prisma).update(caller(), INTERVIEW, noShow('Did not come'));
    expect(changeStage).toHaveBeenCalledWith(tx, {
      submissionId: SUBMISSION,
      from: 'INTERVIEW_COMPLETED',
      to: 'DROPPED',
      status: 'NO_SHOW',
      note: 'Round 3: Not attended. Did not come',
      changedById: ME,
    });
  });

  it('trims the reason in the stage-log note', async () => {
    const { prisma } = mock({ pipeline: { stage: 'INTERVIEW_SCHEDULED' } });
    await service(prisma).update(caller(), INTERVIEW, noShow('  Sick  '));
    expect(vi.mocked(changeStage).mock.calls[0]?.[1].note).toBe(
      'Round 2: Not attended. Sick',
    );
  });

  it.each([undefined, null, '', '   '])(
    'is 400 without a reason (%j) and reads or writes nothing',
    async (note) => {
      const { prisma, tx } = mock({
        pipeline: { stage: 'INTERVIEW_SCHEDULED' },
      });
      await expect(
        service(prisma).update(caller(), INTERVIEW, {
          status: 'NO_SHOW',
          note,
        } as UpdateDto),
      ).rejects.toThrow(new BadRequestException(OUTCOME_REASON_REQUIRED));
      expect(prisma.submission.findUniqueOrThrow).not.toHaveBeenCalled();
      expect(prisma.$transaction).not.toHaveBeenCalled();
      expect(tx.interviewChange.create).not.toHaveBeenCalled();
      expect(changeStage).not.toHaveBeenCalled();
    },
  );

  it.each<[string, Role, string]>([
    ['a Recruiter', 'RECRUITER', ME],
    ['a Team Lead', 'TL', ME],
    ['a Manager of another client', 'MANAGER', STAFF],
  ])(
    '%s raises a stage-change request instead of moving, and the round is still marked (D-2371, T-2516)',
    async (_, role, managerId) => {
      const { prisma, tx } = mock({
        pipeline: {
          stage: 'INTERVIEW_SCHEDULED',
          client: jobClient(managerId),
        },
      });
      await service(prisma).update(caller(role), INTERVIEW, noShow());
      expect(tx.interview.updateMany.mock.calls[0]?.[0].data.status).toBe(
        'NO_SHOW',
      );
      expect(tx.interviewChange.create).toHaveBeenCalledTimes(1);
      expect(raiseStageRequest).toHaveBeenCalledWith(tx, {
        submissionId: SUBMISSION,
        candidateName: 'Deepa',
        requester: caller(role),
        from: 'INTERVIEW_SCHEDULED',
        to: 'DROPPED',
        toStatus: 'NO_SHOW',
        note: 'Round 2: Not attended. Phone switched off',
        postInterviewStatus: null,
      });
      expect(changeStage).not.toHaveBeenCalled();
      // The approver is checked when the request is approved, not now.
      expect(assertOutcomeDecider).not.toHaveBeenCalled();
      expect(assertMoveAllowed).toHaveBeenCalledTimes(1);
    },
  );

  it("is 409 for a Recruiter's No show while another request for the candidate waits, and writes nothing", async () => {
    const { prisma } = mock({
      pipeline: { stage: 'INTERVIEW_SCHEDULED', pending: 1 },
    });
    await expect(
      service(prisma).update(caller('RECRUITER'), INTERVIEW, noShow()),
    ).rejects.toThrow(new ConflictException(ALREADY_PENDING));
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('is 403 when the caller may not decide the outcome, and writes nothing', async () => {
    const { prisma } = mock({ pipeline: { stage: 'INTERVIEW_SCHEDULED' } });
    const refused = new ForbiddenException(
      'You do not have permission to do this.',
    );
    vi.mocked(assertOutcomeDecider).mockRejectedValue(refused);
    await expect(
      service(prisma).update(caller(), INTERVIEW, noShow()),
    ).rejects.toThrow(refused);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('a candidate with a joining date is Not joined: its onboarding owner drops them, any other Team Lead asks (D-22513, T-2516)', async () => {
    const lead = (id: string) => ({
      id,
      name: 'Deepa Lead',
      role: 'TL',
      reportsToId: ME,
      archivedAt: null,
    });
    const at = (ownerId: string) =>
      mock({
        pipeline: {
          stage: 'INTERVIEW_COMPLETED',
          joining: { id: 'joining-1' },
          client: jobClient(ME, lead(ownerId)),
        },
      });
    await service(at(STAFF).prisma).update(caller('TL'), INTERVIEW, noShow());
    expect(changeStage).toHaveBeenCalledTimes(1);
    expect(raiseStageRequest).not.toHaveBeenCalled();
    await service(at('someone').prisma).update(
      caller('TL'),
      INTERVIEW,
      noShow(),
    );
    expect(changeStage).toHaveBeenCalledTimes(1);
    expect(raiseStageRequest).toHaveBeenCalledTimes(1);
  });

  it("is refused by the agency's pipeline rules like any move, and writes nothing", async () => {
    const { prisma } = mock({ pipeline: { stage: 'INTERVIEW_SCHEDULED' } });
    const refused = new BadRequestException('This move is not allowed.');
    vi.mocked(assertMoveAllowed).mockRejectedValue(refused);
    await expect(
      service(prisma).update(caller(), INTERVIEW, noShow()),
    ).rejects.toThrow(refused);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('is 404 for an interview outside the caller scope, before any move check', async () => {
    const { prisma } = mock({
      current: null,
      pipeline: { stage: 'INTERVIEW_SCHEDULED' },
    });
    await expect(
      service(prisma).update(caller('RECRUITER'), INTERVIEW, noShow()),
    ).rejects.toThrow(new NotFoundException('This interview was not found.'));
    expect(prisma.interview.findFirst.mock.calls[0]?.[0].where.AND).toEqual([
      { id: INTERVIEW },
      interviewWriteScope(caller('RECRUITER')),
      { submission: LIVE_SUBMISSION },
    ]);
    expect(prisma.submission.findUniqueOrThrow).not.toHaveBeenCalled();
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it.each(['SCREENING', 'SELECTED', 'JOINED', 'DROPPED'] as const)(
    'leaves a candidate at %s where it is: the No show is logged, no move or request',
    async (stage) => {
      const { prisma, tx } = mock({
        pipeline: { stage, status: stage === 'DROPPED' ? 'REJECTED' : null },
      });
      await service(prisma).update(caller('RECRUITER'), INTERVIEW, noShow());
      expect(tx.interviewChange.create).toHaveBeenCalledTimes(1);
      expect(changeStage).not.toHaveBeenCalled();
      expect(raiseStageRequest).not.toHaveBeenCalled();
      expect(assertMoveAllowed).not.toHaveBeenCalled();
      expect(tx.submissionStageChange.create).not.toHaveBeenCalled();
    },
  );

  it('does nothing more for a candidate already Dropped / No show', async () => {
    const { prisma, tx } = mock({
      pipeline: { stage: 'DROPPED', status: 'NO_SHOW' },
    });
    await service(prisma).update(caller(), INTERVIEW, noShow());
    expect(tx.interviewChange.create).toHaveBeenCalledTimes(1);
    expect(changeStage).not.toHaveBeenCalled();
  });

  it('a No show that does not change the status (already No show) moves nothing', async () => {
    const { prisma } = mock({
      current: interviewRow({ status: 'NO_SHOW' }),
      pipeline: { stage: 'INTERVIEW_SCHEDULED' },
    });
    await service(prisma).update(caller(), INTERVIEW, noShow());
    expect(prisma.submission.findUniqueOrThrow).not.toHaveBeenCalled();
    expect(changeStage).not.toHaveBeenCalled();
  });

  it('a reschedule keeps the candidate in Interview scheduled and the old date in the change row', async () => {
    const { prisma, tx } = mock({
      lockedStage: 'INTERVIEW_SCHEDULED',
      pipeline: { stage: 'INTERVIEW_SCHEDULED' },
    });
    await service(prisma).update(
      caller(),
      INTERVIEW,
      updateDto({ scheduledAt: T1.toISOString(), note: 'Client busy' }),
    );
    expect(tx.interviewChange.create.mock.calls[0]?.[0].data).toMatchObject({
      fromScheduledAt: T0,
      toScheduledAt: T1,
      fromStatus: 'SCHEDULED',
      toStatus: 'SCHEDULED',
    });
    expect(prisma.submission.findUniqueOrThrow).not.toHaveBeenCalled();
    expect(changeStage).not.toHaveBeenCalled();
    expect(raiseStageRequest).not.toHaveBeenCalled();
    // Already at Interview scheduled: advanceStage moves nothing forward.
    expect(tx.submissionStageChange.create).not.toHaveBeenCalled();
  });

  it('a reschedule of a No-show round re-opens it as Scheduled once the candidate is back at Interview scheduled', async () => {
    // The No show dropped the candidate; someone moved them back to Interview scheduled first.
    const { prisma, tx } = mock({
      lockedStage: 'INTERVIEW_SCHEDULED',
      current: interviewRow({ status: 'NO_SHOW' }),
      pipeline: { stage: 'INTERVIEW_SCHEDULED' },
    });
    await service(prisma).update(
      caller(),
      INTERVIEW,
      updateDto({ scheduledAt: T1.toISOString() }),
    );
    expect(tx.interview.updateMany.mock.calls[0]?.[0].data.status).toBe(
      'SCHEDULED',
    );
    expect(changeStage).not.toHaveBeenCalled();
  });

  it('refuses to rebook a No-show round while its No show has the candidate Dropped / No show (400), and writes nothing', async () => {
    const { prisma, tx } = mock({
      lockedStage: 'DROPPED',
      current: interviewRow({ status: 'NO_SHOW' }),
      pipeline: { stage: 'DROPPED', status: 'NO_SHOW' },
    });
    await expect(
      service(prisma).update(
        caller(),
        INTERVIEW,
        updateDto({ scheduledAt: T1.toISOString() }),
      ),
    ).rejects.toThrow(new BadRequestException(DROPPED_UPDATE));
    expect(DROPPED_UPDATE).toContain(
      'first move the candidate back to Interview scheduled',
    );
    expect(tx.interview.updateMany).not.toHaveBeenCalled();
    expect(tx.interviewChange.create).not.toHaveBeenCalled();
    expect(changeStage).not.toHaveBeenCalled();
    expect(raiseStageRequest).not.toHaveBeenCalled();
  });

  it('refuses setting a dropped No-show round back to Scheduled without a new time (400)', async () => {
    const { prisma, tx } = mock({
      lockedStage: 'DROPPED',
      current: interviewRow({ status: 'NO_SHOW' }),
      pipeline: { stage: 'DROPPED', status: 'NO_SHOW' },
    });
    await expect(
      service(prisma).update(
        caller(),
        INTERVIEW,
        updateDto({ status: 'SCHEDULED' }),
      ),
    ).rejects.toThrow(new BadRequestException(DROPPED_UPDATE));
    expect(tx.interview.updateMany).not.toHaveBeenCalled();
  });

  it('a No show sent with a new time is a reschedule: the status is kept as sent, no drop', async () => {
    const { prisma } = mock({
      lockedStage: 'INTERVIEW_SCHEDULED',
      pipeline: { stage: 'INTERVIEW_SCHEDULED' },
    });
    await service(prisma).update(
      caller(),
      INTERVIEW,
      updateDto({ scheduledAt: T1.toISOString(), status: 'NO_SHOW' }),
    );
    expect(prisma.submission.findUniqueOrThrow).not.toHaveBeenCalled();
    expect(changeStage).not.toHaveBeenCalled();
  });

  it('a No show after an earlier reschedule still drops the candidate', async () => {
    // The round was moved before (its change row is history); now it is missed.
    const { prisma, tx } = mock({
      current: { ...interviewRow({ scheduledAt: T1 }), rescheduleCount: 1 },
      pipeline: { stage: 'INTERVIEW_SCHEDULED' },
    } as Parameters<typeof mock>[0]);
    await service(prisma).update(caller(), INTERVIEW, noShow('Did not come'));
    expect(tx.interview.updateMany.mock.calls[0]?.[0].data).not.toHaveProperty(
      'rescheduleCount',
    );
    expect(tx.interviewChange.create.mock.calls[0]?.[0].data).toMatchObject({
      fromScheduledAt: T1,
      toScheduledAt: T1,
      toStatus: 'NO_SHOW',
    });
    expect(changeStage).toHaveBeenCalledWith(
      tx,
      expect.objectContaining({ to: 'DROPPED', status: 'NO_SHOW' }),
    );
  });
});

describe('InterviewsService.update: guards', () => {
  it('is 409 when the interview changed between the read and the write, and logs nothing', async () => {
    const { prisma, tx } = mock({ updated: 0 });
    await expect(
      service(prisma).update(
        caller(),
        INTERVIEW,
        updateDto({ scheduledAt: T1.toISOString() }),
      ),
    ).rejects.toThrow(new ConflictException(CHANGED_MEANWHILE));
    expect(tx.interviewChange.create).not.toHaveBeenCalled();
    expect(tx.submission.updateMany).not.toHaveBeenCalled();
    expect(tx.submissionStageChange.create).not.toHaveBeenCalled();
  });

  it('refuses a new time for a dropped candidate (seen under the lock) and changes nothing', async () => {
    const { prisma, tx } = mock({ lockedStage: 'DROPPED' });
    await expect(
      service(prisma).update(
        caller(),
        INTERVIEW,
        updateDto({ scheduledAt: T1.toISOString() }),
      ),
    ).rejects.toThrow(new BadRequestException(DROPPED_UPDATE));
    expect(tx.interview.updateMany).not.toHaveBeenCalled();
    expect(tx.interviewChange.create).not.toHaveBeenCalled();
  });

  it.each(['SCHEDULED', 'COMPLETED'] as const)(
    "refuses setting a dropped candidate's interview to %s",
    async (status) => {
      const { prisma, tx } = mock({
        lockedStage: 'DROPPED',
        current: interviewRow({ status: 'CANCELLED' }),
      });
      await expect(
        service(prisma).update(caller(), INTERVIEW, updateDto({ status })),
      ).rejects.toThrow(new BadRequestException(DROPPED_UPDATE));
      expect(tx.interview.updateMany).not.toHaveBeenCalled();
    },
  );

  it.each(['CANCELLED', 'NO_SHOW'] as const)(
    "still lets a dropped candidate's interview be set to %s",
    async (status) => {
      const { prisma, tx } = mock({ lockedStage: 'DROPPED' });
      await service(prisma).update(caller(), INTERVIEW, updateDto({ status }));
      expect(tx.interview.updateMany).toHaveBeenCalledTimes(1);
      expect(tx.interviewChange.create).toHaveBeenCalledTimes(1);
    },
  );

  it("still lets a dropped candidate's interview details be edited (no time or status change)", async () => {
    const { prisma, tx } = mock({ lockedStage: 'DROPPED' });
    await service(prisma).update(
      caller(),
      INTERVIEW,
      updateDto({ interviewerName: 'Deepa' }),
    );
    expect(tx.interview.updateMany).toHaveBeenCalledTimes(1);
    expect(tx.$queryRaw).not.toHaveBeenCalled();
    expect(tx.interviewChange.create.mock.calls[0]?.[0].data).toMatchObject({
      changedDetails: ['INTERVIEWER'],
      toInterviewerName: 'Deepa',
    });
  });

  it('writes nothing to the log when the details sent equal the stored ones (T-1710)', async () => {
    const { prisma, tx } = mock({
      current: interviewRow({ location: 'Pune', notes: 'Bring ID' }),
    });
    await service(prisma).update(caller(), INTERVIEW, {
      location: 'Pune',
      interviewerName: null,
      notes: 'Bring ID',
    } as UpdateDto);
    expect(tx.interview.updateMany).toHaveBeenCalledTimes(1);
    expect(tx.interviewChange.create).not.toHaveBeenCalled();
  });
});

describe('lineup breakdown (T-1752)', () => {
  const sub = (owner: string, client: string, job: string) => ({
    owner: { id: `o-${owner}`, name: owner },
    requirement: {
      id: `r-${job}`,
      title: job,
      client: { id: `c-${client}`, name: client },
    },
  });

  it('picks the recruiter, client or job a submission falls under', () => {
    const s = sub('Deepa', 'Deepa Textiles', 'Telecaller');
    expect(dimensionOf('RECRUITER', s)).toEqual({
      id: 'o-Deepa',
      label: 'Deepa',
    });
    expect(dimensionOf('CLIENT', s)).toEqual({
      id: 'c-Deepa Textiles',
      label: 'Deepa Textiles',
    });
    expect(dimensionOf('JOB', s)).toEqual({
      id: 'r-Telecaller',
      label: 'Telecaller (Deepa Textiles)',
    });
  });

  it('adds the counts per group, biggest first, and the rows add up', () => {
    const a = { id: 'a', label: 'A' };
    const b = { id: 'b', label: 'B' };
    const rows = tallyBreakdown([
      { dimension: a, fresh: 1, rescheduled: 0 },
      { dimension: b, fresh: 2, rescheduled: 1 },
      { dimension: a, fresh: 0, rescheduled: 1 },
    ]);
    expect(rows).toEqual([
      { id: 'b', label: 'B', fresh: 2, rescheduled: 1, total: 3 },
      { id: 'a', label: 'A', fresh: 1, rescheduled: 1, total: 2 },
    ]);
  });

  it('is empty for no line-ups', () => {
    expect(tallyBreakdown([])).toEqual([]);
  });

  it('orders day and week rows oldest first (T-2060)', () => {
    const rows = tallyBreakdown(
      [
        {
          dimension: { id: '2026-11-20', label: '2026-11-20' },
          fresh: 5,
          rescheduled: 0,
        },
        {
          dimension: { id: '2026-11-18', label: '2026-11-18' },
          fresh: 1,
          rescheduled: 0,
        },
      ],
      'DATE',
    );
    expect(rows.map((r) => r.id)).toEqual(['2026-11-18', '2026-11-20']);
  });
});

describe('lineupDayOf (T-2060)', () => {
  // 2026-11-18 20:00 UTC is 19 Nov 01:30 in India (a Thursday); 2026-11-23 is a Monday.
  const original = new Date('2026-11-18T20:00:00Z');
  const moved = new Date('2026-11-23T05:00:00Z');
  it('counts Fresh on the first day (India) and Rescheduled on the day it sits now', () => {
    const row = { scheduledAt: moved, originalScheduledAt: original };
    expect(lineupDayOf('DAY', 'FRESH', row)).toBe('2026-11-19');
    expect(lineupDayOf('DAY', 'RESCHEDULED', row)).toBe('2026-11-23');
  });
  it('reads a row without the first time as scheduled where it is', () => {
    expect(
      lineupDayOf('DAY', 'FRESH', {
        scheduledAt: moved,
        originalScheduledAt: null,
      }),
    ).toBe('2026-11-23');
  });
  it('folds a day into the Monday of its week', () => {
    const row = { scheduledAt: moved, originalScheduledAt: original };
    expect(lineupDayOf('WEEK', 'FRESH', row)).toBe('2026-11-16');
    expect(lineupDayOf('WEEK', 'RESCHEDULED', row)).toBe('2026-11-23');
  });
});

describe('InterviewsService.lineupBreakdown by day and week (T-2060)', () => {
  const caller = {
    agencyId: '00000000-0000-4000-8000-000000000001',
    id: ME,
    role: 'RECRUITER' as Role,
  };
  const query = (by: 'DAY' | 'WEEK') =>
    ({ by, page: 1, pageSize: 20 }) as Parameters<
      InterviewsService['lineupBreakdown']
    >[1];

  it('counts each line-up on its day under the scoped line-up filters; rows add up', async () => {
    const findMany = vi
      .fn()
      .mockResolvedValueOnce([
        {
          scheduledAt: new Date('2026-11-20T05:00:00Z'),
          originalScheduledAt: new Date('2026-11-18T05:00:00Z'),
        },
        {
          scheduledAt: new Date('2026-11-18T06:00:00Z'),
          originalScheduledAt: null,
        },
      ])
      .mockResolvedValueOnce([
        {
          scheduledAt: new Date('2026-11-20T05:00:00Z'),
          originalScheduledAt: new Date('2026-11-18T05:00:00Z'),
        },
      ]);
    const out = await service({ interview: { findMany } }).lineupBreakdown(
      caller,
      query('DAY'),
    );
    expect(out).toEqual({
      by: 'DAY',
      items: [
        {
          id: '2026-11-18',
          label: '2026-11-18',
          fresh: 2,
          rescheduled: 0,
          total: 2,
        },
        {
          id: '2026-11-20',
          label: '2026-11-20',
          fresh: 0,
          rescheduled: 1,
          total: 1,
        },
      ],
      fresh: 2,
      rescheduled: 1,
      total: 3,
    });
    const where = JSON.stringify(findMany.mock.calls[0]?.[0].where);
    expect(where).toContain(JSON.stringify(interviewScope(caller)));
    expect(where).toContain('NO_SHOW');
    expect(JSON.stringify(findMany.mock.calls[1]?.[0].where)).toContain(
      'rescheduleCount',
    );
  });

  it('refuses a range with too many interviews', async () => {
    const findMany = vi.fn().mockResolvedValue(
      Array.from({ length: 5001 }, () => ({
        scheduledAt: new Date(),
        originalScheduledAt: null,
      })),
    );
    await expect(
      service({ interview: { findMany } }).lineupBreakdown(
        caller,
        query('WEEK'),
      ),
    ).rejects.toThrow(BREAKDOWN_TOO_BIG);
  });
});

describe('InterviewsService.lineupBreakdown (T-1752)', () => {
  const caller = {
    agencyId: '00000000-0000-4000-8000-000000000001',
    id: ME,
    role: 'RECRUITER' as Role,
  };
  const submissionRow = (id: string, owner: string) => ({
    id,
    owner: { id: `o-${owner}`, name: owner },
    requirement: {
      id: 'r1',
      title: 'Telecaller',
      client: { id: 'c1', name: 'Deepa Textiles' },
    },
  });

  it('groups under the same filters as the flat report and totals add up', async () => {
    const groupBy = vi
      .fn()
      .mockResolvedValueOnce([
        { submissionId: 's1', _count: { _all: 2 } },
        { submissionId: 's2', _count: { _all: 1 } },
      ])
      .mockResolvedValueOnce([{ submissionId: 's1', _count: { _all: 1 } }]);
    const findMany = vi
      .fn()
      .mockResolvedValue([
        submissionRow('s1', 'Deepa'),
        submissionRow('s2', 'Asha'),
      ]);
    const prisma = { interview: { groupBy }, submission: { findMany } };
    const out = await service(prisma).lineupBreakdown(caller, {
      by: 'RECRUITER',
      page: 1,
      pageSize: 20,
    } as Parameters<InterviewsService['lineupBreakdown']>[1]);
    expect(out).toEqual({
      by: 'RECRUITER',
      items: [
        { id: 'o-Deepa', label: 'Deepa', fresh: 2, rescheduled: 1, total: 3 },
        { id: 'o-Asha', label: 'Asha', fresh: 1, rescheduled: 0, total: 1 },
      ],
      fresh: 3,
      rescheduled: 1,
      total: 4,
    });
    const where = JSON.stringify(groupBy.mock.calls[0]?.[0].where);
    expect(where).toContain('NO_SHOW');
    expect(where).not.toContain('COMPLETED');
    expect(where).toContain(ME);
  });

  it('is 422 when the range holds too many submissions', async () => {
    const groupBy = vi.fn().mockResolvedValue(
      Array.from({ length: 5001 }, (_, i) => ({
        submissionId: `s${i}`,
        _count: { _all: 1 },
      })),
    );
    await expect(
      service({ interview: { groupBy } }).lineupBreakdown(caller, {
        by: 'CLIENT',
      } as Parameters<InterviewsService['lineupBreakdown']>[1]),
    ).rejects.toThrow(BREAKDOWN_TOO_BIG);
  });
});

// ---------------------------------------------------------------------------------------------
// R2-19: results, the write reach, the line-up counts, the list filters and the caps.
// ---------------------------------------------------------------------------------------------

/** The service with its Selected mail spy in reach, so a test can say whether the email went. */
function mailed(prisma: object) {
  const send = vi.fn().mockResolvedValue(undefined);
  const svc = new InterviewsService(
    prisma as unknown as PrismaService,
    {
      get: vi
        .fn()
        .mockImplementation(async (key: string) =>
          key === 'interviews.lineupStatuses' ? 'open' : true,
        ),
    } as unknown as AppSettingsService,
    { send } as unknown as SelectedConfirmationService,
  );
  return { svc, send };
}

describe('InterviewsService.update: a result (T-2059, D-2282)', () => {
  beforeEach(() => {
    vi.mocked(assertMoveAllowed).mockReset().mockResolvedValue(undefined);
    vi.mocked(assertOutcomeDecider).mockReset().mockResolvedValue(undefined);
    vi.mocked(changeStage).mockReset().mockResolvedValue(undefined);
    vi.mocked(raiseStageRequest).mockReset().mockResolvedValue('request-1');
  });

  const result = (r: UpdateDto['result'], note?: string | null) =>
    ({ result: r, note }) as UpdateDto;

  it('is refused together with a move to another time, and nothing is read or written', async () => {
    const { prisma, tx } = mock();
    await expect(
      service(prisma).update(caller(), INTERVIEW, {
        result: 'SELECTED',
        scheduledAt: T1.toISOString(),
        note: 'Asked',
        rescheduleSide: 'CANDIDATE',
      } as UpdateDto),
    ).rejects.toThrow(new BadRequestException(RESULT_WITH_MOVE));
    expect(prisma.submission.findUniqueOrThrow).not.toHaveBeenCalled();
    expect(prisma.$transaction).not.toHaveBeenCalled();
    expect(tx.interviewChange.create).not.toHaveBeenCalled();
  });

  it.each(['SCHEDULED', 'CANCELLED', 'NO_SHOW'] as const)(
    'is refused with status %s: a result completes the interview',
    async (status) => {
      const { prisma } = mock();
      await expect(
        service(prisma).update(caller(), INTERVIEW, {
          result: 'SELECTED',
          status,
          note: 'Good',
        } as UpdateDto),
      ).rejects.toThrow(new BadRequestException(RESULT_NEEDS_COMPLETED));
      expect(prisma.$transaction).not.toHaveBeenCalled();
    },
  );

  it('accepts the status Completed next to a result', async () => {
    const { prisma } = mock({ pipeline: { stage: 'INTERVIEW_COMPLETED' } });
    await service(prisma).update(caller('BOSS'), INTERVIEW, {
      result: 'SELECTED',
      status: 'COMPLETED',
    } as UpdateDto);
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
  });

  it('tells the line the result in the update transaction, by the caller (T-2452)', async () => {
    vi.mocked(notifyInterviewResult).mockClear();
    const { prisma, tx } = mock({ pipeline: { stage: 'INTERVIEW_COMPLETED' } });
    await service(prisma).update(caller('BOSS'), INTERVIEW, {
      result: 'SELECTED',
      status: 'COMPLETED',
    } as UpdateDto);
    expect(notifyInterviewResult).toHaveBeenCalledTimes(1);
    expect(notifyInterviewResult).toHaveBeenCalledWith(tx, expect.any(String), {
      submissionId: expect.any(String),
      label: 'Selected',
    });
  });

  it('tells nobody a result when the update records none (T-2452)', async () => {
    vi.mocked(notifyInterviewResult).mockClear();
    const { prisma } = mock();
    await service(prisma).update(caller('BOSS'), INTERVIEW, {
      status: 'CANCELLED',
      note: 'Candidate asked to cancel',
    } as UpdateDto);
    expect(notifyInterviewResult).not.toHaveBeenCalled();
  });

  it.each(['REJECTED', 'NOT_INTERESTED', 'HOLD'] as const)(
    'a %s result needs a reason: none, blank or null is 400 and writes nothing',
    async (r) => {
      for (const note of [undefined, null, '', '   ']) {
        const { prisma } = mock({ pipeline: { stage: 'INTERVIEW_COMPLETED' } });
        await expect(
          service(prisma).update(caller(), INTERVIEW, result(r, note)),
        ).rejects.toThrow(new BadRequestException(RESULT_REASON_REQUIRED));
        expect(prisma.submission.findUniqueOrThrow).not.toHaveBeenCalled();
        expect(prisma.$transaction).not.toHaveBeenCalled();
      }
    },
  );

  it('Selected needs no reason, completes the round, and moves the candidate without advancing the stage', async () => {
    const { prisma, tx, order } = mock({
      current: interviewRow({ round: 2 }),
      pipeline: { stage: 'INTERVIEW_COMPLETED' },
    });
    vi.mocked(changeStage).mockImplementation(async () => {
      order.push('change stage');
    });
    await service(prisma).update(caller('BOSS'), INTERVIEW, result('SELECTED'));
    expect(tx.interview.updateMany.mock.calls[0]?.[0].data).toMatchObject({
      status: 'COMPLETED',
      result: 'SELECTED',
    });
    expect(tx.interviewChange.create.mock.calls[0]?.[0].data).toMatchObject({
      fromStatus: 'SCHEDULED',
      toStatus: 'COMPLETED',
      result: 'SELECTED',
      note: null,
      changedById: ME,
    });
    expect(assertMoveAllowed).toHaveBeenCalledWith(prisma, {
      submissionId: SUBMISSION,
      from: 'INTERVIEW_COMPLETED',
      to: 'SELECTED',
      note: undefined,
    });
    expect(assertOutcomeDecider).toHaveBeenCalledTimes(1);
    expect(changeStage).toHaveBeenCalledWith(tx, {
      submissionId: SUBMISSION,
      from: 'INTERVIEW_COMPLETED',
      to: 'SELECTED',
      status: null,
      note: 'Round 2: Selected',
      changedById: ME,
    });
    // The result's move replaces the Completed status's own advance to Interview completed; the only submission
    // write here is the post-interview outcome (T-2469), which never names a stage.
    expect(tx.submission.updateMany).toHaveBeenCalledTimes(1);
    expect(tx.submission.updateMany).toHaveBeenCalledWith({
      where: { id: SUBMISSION, postInterviewStatus: null },
      data: { postInterviewStatus: 'SELECTED' },
    });
    expect(order).not.toContain('move stage');
    expect(order.indexOf('change log')).toBeLessThan(
      order.indexOf('change stage'),
    );
  });

  it('puts the trimmed reason after the label in the stage-log note', async () => {
    const { prisma } = mock({
      current: interviewRow({ round: 3 }),
      pipeline: { stage: 'INTERVIEW_COMPLETED' },
    });
    await service(prisma).update(
      caller('MANAGER'),
      INTERVIEW,
      result('REJECTED', '  Salary too high  '),
    );
    expect(vi.mocked(changeStage).mock.calls[0]?.[1]).toMatchObject({
      to: 'DROPPED',
      status: 'REJECTED',
      note: 'Round 3: Rejected. Salary too high',
    });
  });

  it('Hold keeps the candidate at Interview completed with the Selected-hold status', async () => {
    const { prisma, tx } = mock({ pipeline: { stage: 'INTERVIEW_SCHEDULED' } });
    await service(prisma).update(
      caller('RECRUITER'),
      INTERVIEW,
      result('HOLD', 'Client wants to compare'),
    );
    // Interview completed is not an approval stage, so even a Recruiter moves it directly.
    expect(raiseStageRequest).not.toHaveBeenCalled();
    expect(assertOutcomeDecider).toHaveBeenCalledTimes(1);
    expect(changeStage).toHaveBeenCalledWith(tx, {
      submissionId: SUBMISSION,
      from: 'INTERVIEW_SCHEDULED',
      to: 'INTERVIEW_COMPLETED',
      status: 'SELECTED_HOLD',
      note: 'Round 2: Hold. Client wants to compare',
      changedById: STAFF,
    });
  });

  it('writes the round and its log but moves nobody when the candidate is already at that stage and status', async () => {
    const { prisma, tx } = mock({
      pipeline: { stage: 'SELECTED', status: null },
    });
    const { svc, send } = mailed(prisma);
    await svc.update(caller('BOSS'), INTERVIEW, result('SELECTED'));
    expect(tx.interview.updateMany).toHaveBeenCalledTimes(1);
    expect(tx.interviewChange.create).toHaveBeenCalledTimes(1);
    expect(assertMoveAllowed).not.toHaveBeenCalled();
    expect(changeStage).not.toHaveBeenCalled();
    expect(raiseStageRequest).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
  });

  it.each(['RECRUITER', 'TL'] as const)(
    "a %s's Selected or dropping result asks for the move and the round is still marked",
    async (role) => {
      const { prisma, tx } = mock({
        current: interviewRow({ round: 2 }),
        pipeline: { stage: 'INTERVIEW_COMPLETED' },
      });
      const { svc, send } = mailed(prisma);
      await svc.update(
        caller(role),
        INTERVIEW,
        result('REJECTED', 'Not a fit'),
      );
      expect(tx.interview.updateMany.mock.calls[0]?.[0].data.result).toBe(
        'REJECTED',
      );
      expect(raiseStageRequest).toHaveBeenCalledWith(tx, {
        submissionId: SUBMISSION,
        candidateName: 'Deepa',
        requester: caller(role),
        from: 'INTERVIEW_COMPLETED',
        to: 'DROPPED',
        toStatus: 'REJECTED',
        note: 'Round 2: Rejected. Not a fit',
        postInterviewStatus: 'REJECTED',
      });
      expect(changeStage).not.toHaveBeenCalled();
      expect(assertOutcomeDecider).not.toHaveBeenCalled();
      expect(send).not.toHaveBeenCalled();
    },
  );

  it('is 409 for a Recruiter while a request for the candidate already waits, before any write', async () => {
    const { prisma, tx } = mock({
      pipeline: { stage: 'INTERVIEW_COMPLETED', pending: 1 },
    });
    await expect(
      service(prisma).update(
        caller('RECRUITER'),
        INTERVIEW,
        result('SELECTED'),
      ),
    ).rejects.toThrow(new ConflictException(ALREADY_PENDING));
    expect(prisma.$transaction).not.toHaveBeenCalled();
    expect(tx.interviewChange.create).not.toHaveBeenCalled();
  });

  it('a pending request does not block a Manager, who moves directly', async () => {
    const { prisma } = mock({
      pipeline: { stage: 'INTERVIEW_COMPLETED', pending: 1 },
    });
    await service(prisma).update(
      caller('MANAGER'),
      INTERVIEW,
      result('SELECTED'),
    );
    expect(changeStage).toHaveBeenCalledTimes(1);
  });

  it('maps a unique violation of two requests at once to the pending 409', async () => {
    const { prisma, tx } = mock({
      pipeline: { stage: 'INTERVIEW_COMPLETED' },
    });
    vi.mocked(raiseStageRequest).mockRejectedValue(
      new Prisma.PrismaClientKnownRequestError('dup', {
        code: 'P2002',
        clientVersion: 'test',
      }),
    );
    await expect(
      service(prisma).update(
        caller('RECRUITER'),
        INTERVIEW,
        result('SELECTED'),
      ),
    ).rejects.toThrow(new ConflictException(ALREADY_PENDING));
    expect(tx.interview.updateMany).toHaveBeenCalledTimes(1);
  });

  it('rethrows any other write error untouched', async () => {
    const { prisma, tx } = mock({ pipeline: { stage: 'INTERVIEW_COMPLETED' } });
    const boom = new Error('connection lost');
    tx.interview.updateMany.mockRejectedValue(boom);
    await expect(
      service(prisma).update(caller('BOSS'), INTERVIEW, result('SELECTED')),
    ).rejects.toBe(boom);
  });

  it('emails the line once after the commit when a Selected result moves the candidate', async () => {
    const { prisma, order } = mock({
      pipeline: { stage: 'INTERVIEW_COMPLETED' },
    });
    const { svc, send } = mailed(prisma);
    send.mockImplementation(async () => {
      order.push('mail');
    });
    await svc.update(caller('BOSS'), INTERVIEW, result('SELECTED'));
    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith(SUBMISSION);
    expect(order.indexOf('change log')).toBeLessThan(order.indexOf('mail'));
  });

  it('sends no email when the write rolls back (changed meanwhile)', async () => {
    const { prisma } = mock({
      pipeline: { stage: 'INTERVIEW_COMPLETED' },
      updated: 0,
    });
    const { svc, send } = mailed(prisma);
    await expect(
      svc.update(caller('BOSS'), INTERVIEW, result('SELECTED')),
    ).rejects.toThrow(new ConflictException(CHANGED_MEANWHILE));
    expect(send).not.toHaveBeenCalled();
    expect(changeStage).not.toHaveBeenCalled();
  });
});

describe('InterviewsService.update: status and No show side effects', () => {
  beforeEach(() => {
    vi.mocked(assertMoveAllowed).mockReset().mockResolvedValue(undefined);
    vi.mocked(assertOutcomeDecider).mockReset().mockResolvedValue(undefined);
    vi.mocked(changeStage).mockReset().mockResolvedValue(undefined);
    vi.mocked(raiseStageRequest).mockReset().mockResolvedValue('request-1');
  });

  it.each(['SELECTED', 'JOINED', 'SCREENING'] as const)(
    'a No show for a candidate at %s marks the round and leaves the stage alone',
    async (stage) => {
      const { prisma, tx } = mock({ pipeline: { stage } });
      await service(prisma).update(caller('BOSS'), INTERVIEW, {
        status: 'NO_SHOW',
        note: 'Did not come',
      } as UpdateDto);
      expect(tx.interview.updateMany.mock.calls[0]?.[0].data.status).toBe(
        'NO_SHOW',
      );
      expect(tx.interviewChange.create).toHaveBeenCalledTimes(1);
      expect(assertMoveAllowed).not.toHaveBeenCalled();
      expect(changeStage).not.toHaveBeenCalled();
      expect(raiseStageRequest).not.toHaveBeenCalled();
    },
  );

  it('Cancelled writes the log row and never moves the stage', async () => {
    const { prisma, tx } = mock();
    await service(prisma).update(caller(), INTERVIEW, {
      status: 'CANCELLED',
      note: 'Client postponed',
    } as UpdateDto);
    expect(tx.interviewChange.create.mock.calls[0]?.[0].data).toMatchObject({
      fromStatus: 'SCHEDULED',
      toStatus: 'CANCELLED',
      note: 'Client postponed',
    });
    expect(tx.submission.updateMany).not.toHaveBeenCalled();
    expect(changeStage).not.toHaveBeenCalled();
  });

  it('looks the interview up under the write scope, not the wider read scope', async () => {
    const wide = { ...caller('RECRUITER'), recordScope: 'AGENCY' as const };
    const { prisma } = mock({ current: null });
    await expect(
      service(prisma).update(wide, INTERVIEW, {
        notes: 'x',
        note: 'y',
      } as UpdateDto),
    ).rejects.toThrow(NotFoundException);
    const and = prisma.interview.findFirst.mock.calls[0]?.[0].where.AND;
    expect(and[1]).toEqual(interviewWriteScope(wide));
    expect(and[1]).not.toEqual(interviewScope(wide));
  });
});

describe('InterviewsService: reads', () => {
  const NOW = new Date('2026-12-06T10:00:00.000Z');
  const listPrisma = (over: { interview?: object } = {}) => ({
    submission: { findMany: vi.fn().mockResolvedValue([]) },
    interview: {
      findMany: vi.fn().mockResolvedValue([]),
      count: vi.fn().mockResolvedValue(0),
      findFirst: vi.fn().mockResolvedValue(null),
      ...over.interview,
    },
    interviewChange: {
      findMany: vi.fn().mockResolvedValue([]),
      count: vi.fn().mockResolvedValue(0),
      fields: CHANGE_FIELDS,
    },
    submissionPostInterviewChange: { findMany: vi.fn().mockResolvedValue([]) },
    $transaction: vi
      .fn()
      .mockImplementation(async (ops: Promise<unknown>[]) => Promise.all(ops)),
  });

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(NOW);
  });
  afterEach(() => vi.useRealTimers());

  describe('lineup', () => {
    it('counts Fresh and Rescheduled over the scope, the live rule and the line-up rule', async () => {
      const prisma = listPrisma();
      prisma.interview.count.mockResolvedValueOnce(4).mockResolvedValueOnce(2);
      const out = await service(prisma).lineup(caller('MANAGER'), {
        page: 1,
        pageSize: 20,
        lineup: 'FRESH',
      } as ListInterviewsQuery);
      expect(out).toEqual({
        fresh: 4,
        rescheduled: 2,
        total: 6,
        selected: 0,
        noShow: 0,
        previous: null,
      });
      const [freshCall, movedCall] = prisma.interview.count.mock.calls;
      expect(freshCall?.[0].where).toEqual({
        AND: [
          interviewScope(caller('MANAGER')),
          { submission: LIVE_SUBMISSION },
          lineupWhere('FRESH', undefined, OPEN_RULE),
        ],
      });
      expect(movedCall?.[0].where).toEqual({
        AND: [
          interviewScope(caller('MANAGER')),
          { submission: LIVE_SUBMISSION },
          lineupWhere('RESCHEDULED', undefined, OPEN_RULE),
        ],
      });
    });

    it('reads the line-up rule of the caller’s agency', async () => {
      const get = vi
        .fn()
        .mockImplementation(async (key: string) =>
          key === 'interviews.lineupStatuses' ? 'open' : true,
        );
      const prisma = listPrisma();
      const svc = new InterviewsService(
        prisma as unknown as PrismaService,
        { get } as unknown as AppSettingsService,
        { send: vi.fn() } as unknown as SelectedConfirmationService,
      );
      await svc.lineup(caller('BOSS'), {
        page: 1,
        pageSize: 20,
      } as ListInterviewsQuery);
      expect(get).toHaveBeenCalledWith(
        'interviews.lineupStatuses',
        caller('BOSS').agencyId,
      );
      expect(get).toHaveBeenCalledWith(
        'interviews.lineupKeepHistory',
        caller('BOSS').agencyId,
      );
    });
  });

  describe('list filters', () => {
    it('adds status, outcome, result, submission, candidate and search next to the scope and the live rule', async () => {
      const prisma = listPrisma();
      await service(prisma).list(caller('BOSS'), {
        page: 2,
        pageSize: 10,
        status: 'SCHEDULED',
        outcome: 'NO_SHOW',
        result: 'PENDING',
        submissionId: SUBMISSION,
        candidateId: 'cand-1',
        q: 'Asha',
      } as ListInterviewsQuery);
      const findMany = prisma.interview.findMany.mock.calls[0]?.[0];
      expect(findMany.where.AND).toEqual([
        interviewScope(caller('BOSS')),
        { submission: LIVE_SUBMISSION },
        { status: 'SCHEDULED' },
        interviewOutcomeWhere('NO_SHOW'),
        interviewResultFilterWhere('PENDING', NOW),
        { submissionId: SUBMISSION },
        { submission: { candidateId: 'cand-1' } },
        { submission: submissionSearch('Asha') },
      ]);
      expect(prisma.interview.count.mock.calls[0]?.[0].where).toEqual(
        findMany.where,
      );
      expect(findMany).toMatchObject({
        skip: 10,
        take: 10,
        orderBy: [{ scheduledAt: 'desc' }, { id: 'asc' }],
      });
    });

    it('is the scope and the live rule alone for an empty query', async () => {
      const prisma = listPrisma();
      await service(prisma).list(caller('RECRUITER'), {
        page: 1,
        pageSize: 20,
      } as ListInterviewsQuery);
      expect(prisma.interview.findMany.mock.calls[0]?.[0].where.AND).toEqual([
        interviewScope(caller('RECRUITER')),
        { submission: LIVE_SUBMISSION },
      ]);
    });

    it('answers an empty Page past the end with the real total', async () => {
      const prisma = listPrisma();
      prisma.interview.count.mockResolvedValue(12);
      const page = await service(prisma).list(caller(), {
        page: 5,
        pageSize: 10,
      } as ListInterviewsQuery);
      expect(page).toEqual({ items: [], total: 12, page: 5, pageSize: 10 });
    });
  });

  describe('findOne', () => {
    it('is 404 outside the read scope', async () => {
      const prisma = listPrisma();
      await expect(
        service(prisma).findOne(caller(), INTERVIEW),
      ).rejects.toThrow(NotFoundException);
      expect(prisma.interview.findFirst.mock.calls[0]?.[0].where.AND).toEqual([
        { id: INTERVIEW },
        interviewScope(caller()),
        { submission: LIVE_SUBMISSION },
      ]);
    });

    it.each([
      ['SCHEDULED', 'INTERVIEW_SCHEDULED', true, false],
      ['SCHEDULED', 'JOINED', false, true],
      ['SCHEDULED', 'DROPPED', false, true],
      ['CANCELLED', 'DROPPED', false, false],
    ] as const)(
      'a past %s round of a candidate at %s: pending %s, not recorded %s (T-2508)',
      async (status, stage, pending, notRecorded) => {
        const base = interviewRow({ scheduledAt: T0 });
        const prisma = listPrisma({
          interview: {
            findFirst: vi.fn().mockResolvedValue({
              ...base,
              status,
              result: null,
              submission: { ...base.submission, stage },
            }),
          },
        });
        expect(
          await service(prisma).findOne(caller(), INTERVIEW),
        ).toMatchObject({ pending, notRecorded });
      },
    );

    it('shows the original time as the current one for a round never rescheduled, and the pending flag by the clock', async () => {
      const row = {
        ...interviewRow({ scheduledAt: T0 }),
        originalScheduledAt: null,
        result: null,
        rescheduleCount: 0,
        rescheduleSide: null,
      };
      const prisma = listPrisma({
        interview: { findFirst: vi.fn().mockResolvedValue(row) },
      });
      const out = await service(prisma).findOne(caller(), INTERVIEW);
      expect(out.scheduledAt).toBe(T0.toISOString());
      expect(out.originalScheduledAt).toBe(T0.toISOString());
      expect(out.originalTimeSet).toBe(true);
      expect(out.createdAt).toBe('2026-10-01T05:00:00.000Z');
      // 06 Dec 2026 is long after 20 Oct: scheduled, past, no result.
      expect(out.pending).toBe(true);
      vi.setSystemTime(new Date('2026-10-19T00:00:00.000Z'));
      expect((await service(prisma).findOne(caller(), INTERVIEW)).pending).toBe(
        false,
      );
    });
  });

  describe('Excel INTERVIEWS columns (T-2468)', () => {
    const fullRow = (id: string, vendor: object | null) => ({
      ...interviewRow(),
      id,
      originalScheduledAt: null,
      result: null,
      rescheduleCount: 0,
      rescheduleSide: null,
      submission: {
        id: SUBMISSION,
        stage: 'INTERVIEW_SCHEDULED',
        candidate: {
          id: 'cand-1',
          code: 1,
          name: 'Deepa',
          currentCompany: null,
          phone: '9876543210',
          currentLocation: 'Pune',
          vendor,
        },
        requirement: jobOf(),
        _count: { stageChanges: 0 },
        joining: null as { joiningDate: Date } | null,
        owner: { id: ME, name: 'Deepa Recruiter' },
      },
    });

    it('selects the number, location, vendor and owner on the submission, and leaves the shared brief alone', async () => {
      const prisma = listPrisma();
      await service(prisma).list(caller(), {
        page: 1,
        pageSize: 20,
      } as ListInterviewsQuery);
      const select = prisma.interview.findMany.mock.calls[0]?.[0].select;
      expect(select.submission).toEqual({
        select: INTERVIEW_SUBMISSION_SELECT,
      });
      expect(INTERVIEW_SUBMISSION_SELECT).toEqual({
        ...SUBMISSION_BRIEF_SELECT,
        candidate: {
          select: {
            id: true,
            code: true,
            name: true,
            currentCompany: true,
            phone: true,
            currentLocation: true,
            vendor: { select: { id: true, code: true, name: true } },
          },
        },
        requirement: {
          select: {
            id: true,
            code: true,
            title: true,
            client: {
              select: { id: true, name: true, ...JOINING_CONFIRMER_CLIENT },
            },
          },
        },
        joining: { select: { joiningDate: true } },
        _count: {
          select: { stageChanges: { where: { toStage: 'JOINED' } } },
        },
        owner: { select: { id: true, name: true } },
        postInterviewStatus: true,
      });
      // The shared brief other modules use is unchanged.
      expect(Object.keys(SUBMISSION_BRIEF_SELECT.candidate.select)).toEqual([
        'id',
        'code',
        'name',
        'currentCompany',
      ]);
      expect(SUBMISSION_BRIEF_SELECT).not.toHaveProperty('owner');
    });

    it('says who decides Selected and Dropped and whether it is the caller, and leaks no client columns (T-2516)', async () => {
      const row = fullRow('iv-1', null);
      row.submission.joining = { joiningDate: new Date('2026-12-01') };
      const prisma = listPrisma({
        interview: { findFirst: vi.fn().mockResolvedValue(row) },
      });
      const read = async (role: Role) =>
        (await service(prisma).findOne(caller(role), 'iv-1')).submission;
      const manager = { id: ME, name: 'Deepa Manager' };
      expect(await read('TL')).toMatchObject({
        stageApprover: manager,
        decidesStage: false,
        joiningConfirmer: manager,
        confirmsJoined: false,
        joiningDate: '2026-12-01',
        hasJoined: false,
      });
      for (const role of ['MANAGER', 'BOSS'] as const) {
        expect(await read(role)).toMatchObject({
          decidesStage: true,
          confirmsJoined: true,
        });
      }
      const out = await read('TL');
      expect(out.requirement.client).toEqual({
        id: 'client-1',
        name: 'Deepa Foods',
      });
      expect(out).not.toHaveProperty('joining');
      row.submission._count = { stageChanges: 1 };
      const joined = await read('TL');
      expect(joined.hasJoined).toBe(true);
      expect(joined).not.toHaveProperty('_count');
    });

    it('reads no notes for an empty page', async () => {
      const prisma = listPrisma();
      await service(prisma).list(caller(), {
        page: 1,
        pageSize: 20,
      } as ListInterviewsQuery);
      expect(prisma.interviewChange.findMany).not.toHaveBeenCalled();
    });

    it('takes the latest change note of each row on the page; a row with no change or a blank latest note is null', async () => {
      const prisma = listPrisma({
        interview: {
          findMany: vi
            .fn()
            .mockResolvedValue([
              fullRow('iv-1', { id: 'ven-1', code: 3, name: 'Deepa Staffing' }),
              fullRow('iv-2', null),
              fullRow('iv-3', null),
            ]),
          count: vi.fn().mockResolvedValue(3),
        },
      });
      prisma.interviewChange.findMany.mockResolvedValue([
        { interviewId: 'iv-1', note: 'Candidate did not pick up' },
        { interviewId: 'iv-2', note: null },
      ]);
      const page = await service(prisma).list(caller(), {
        page: 1,
        pageSize: 20,
      } as ListInterviewsQuery);
      expect(prisma.interviewChange.findMany).toHaveBeenCalledWith({
        where: {
          interviewId: { in: ['iv-1', 'iv-2', 'iv-3'] },
          // Only a change that says why the status is what it is (T-2560), never a details edit or a time added.
          OR: [
            { fromStatus: null },
            { NOT: { fromStatus: { equals: 'ref:toStatus' } } },
            { result: { not: null } },
            { rescheduleSide: { not: null } },
            {
              fromTimeSet: true,
              NOT: { fromScheduledAt: { equals: 'ref:toScheduledAt' } },
            },
          ],
        },
        distinct: ['interviewId'],
        orderBy: [
          { interviewId: 'asc' },
          { createdAt: 'desc' },
          { id: 'desc' },
        ],
        select: { interviewId: true, note: true },
      });
      expect(page.items.map((i) => i.lastNote)).toEqual([
        'Candidate did not pick up',
        null,
        null,
      ]);
      expect(page.items[0].submission.candidate).toMatchObject({
        phone: '9876543210',
        currentLocation: 'Pune',
        vendor: { id: 'ven-1', code: 3, name: 'Deepa Staffing' },
      });
      expect(page.items[1].submission.candidate.vendor).toBeNull();
      expect(page.items[1].submission.owner).toEqual({
        id: ME,
        name: 'Deepa Recruiter',
      });
      // The first change row read for originalTimeSet never leaks.
      expect(page.items[0]).not.toHaveProperty('changes');
    });

    it('takes the latest post-interview note only for rows that have an outcome (T-2469)', async () => {
      const withOutcome = (id: string, sub: string, status: string | null) => {
        const row = fullRow(id, null);
        return {
          ...row,
          submission: {
            ...row.submission,
            id: sub,
            postInterviewStatus: status,
          },
        };
      };
      const prisma = listPrisma({
        interview: {
          findMany: vi
            .fn()
            .mockResolvedValue([
              withOutcome('iv-1', 'sub-1', 'HR_SELECT'),
              withOutcome('iv-2', 'sub-2', null),
              withOutcome('iv-3', 'sub-3', 'SELECTED'),
            ]),
          count: vi.fn().mockResolvedValue(3),
        },
      });
      prisma.submissionPostInterviewChange.findMany.mockResolvedValue([
        { submissionId: 'sub-1', note: 'HR liked the trial' },
        { submissionId: 'sub-3', note: null },
      ]);
      const page = await service(prisma).list(caller(), {
        page: 1,
        pageSize: 20,
      } as ListInterviewsQuery);
      expect(
        prisma.submissionPostInterviewChange.findMany,
      ).toHaveBeenCalledWith({
        where: { submissionId: { in: ['sub-1', 'sub-3'] } },
        distinct: ['submissionId'],
        orderBy: [
          { submissionId: 'asc' },
          { createdAt: 'desc' },
          { id: 'desc' },
        ],
        select: { submissionId: true, note: true, createdAt: true },
      });
      expect(page.items.map((i) => i.submission.postInterviewNote)).toEqual([
        'HR liked the trial',
        null,
        null,
      ]);
    });

    it('reads no post-interview note when no row on the page has an outcome', async () => {
      const row = fullRow('iv-1', null);
      const prisma = listPrisma({
        interview: {
          findFirst: vi.fn().mockResolvedValue({
            ...row,
            submission: { ...row.submission, postInterviewStatus: null },
          }),
        },
      });
      const out = await service(prisma).findOne(caller(), 'iv-1');
      expect(out.submission.postInterviewNote).toBeNull();
      expect(
        prisma.submissionPostInterviewChange.findMany,
      ).not.toHaveBeenCalled();
    });

    it.each<Role>(['BOSS', 'MANAGER', 'TL', 'RECRUITER'])(
      'gives %s the phone: every role that reads an interview reads its candidate in full',
      async (role) => {
        const prisma = listPrisma({
          interview: {
            findFirst: vi.fn().mockResolvedValue(fullRow('iv-1', null)),
          },
        });
        const out = await service(prisma).findOne(caller(role), 'iv-1');
        expect(out.submission.candidate.phone).toBe('9876543210');
        expect(prisma.interview.findFirst.mock.calls[0]?.[0].where.AND).toEqual(
          [
            { id: 'iv-1' },
            interviewScope(caller(role)),
            { submission: LIVE_SUBMISSION },
          ],
        );
        expect(
          prisma.interviewChange.findMany.mock.calls[0]?.[0].where,
        ).toMatchObject({ interviewId: { in: ['iv-1'] } });
      },
    );

    it('reads nothing for Accounts: the scope matches no interview, so no phone is sent', async () => {
      const prisma = listPrisma();
      await expect(
        service(prisma).findOne(caller('ACCOUNTS'), 'iv-1'),
      ).rejects.toThrow(NotFoundException);
      expect(interviewScope(caller('ACCOUNTS'))).toEqual({
        submission: submissionScope(caller('ACCOUNTS')),
      });
      expect(prisma.interviewChange.findMany).not.toHaveBeenCalled();
    });
  });

  describe('changes', () => {
    it('is 404 for an interview outside the scope, before any log query', async () => {
      const prisma = listPrisma();
      await expect(
        service(prisma).changes(caller('RECRUITER'), INTERVIEW, {
          page: 1,
          pageSize: 10,
        }),
      ).rejects.toThrow(new NotFoundException('This interview was not found.'));
      expect(prisma.interviewChange.findMany).not.toHaveBeenCalled();
      expect(prisma.interviewChange.count).not.toHaveBeenCalled();
    });

    it('pages this interview’s log newest first and writes dates as ISO strings, a missing from-time as null', async () => {
      const prisma = listPrisma({
        interview: { findFirst: vi.fn().mockResolvedValue(interviewRow()) },
      });
      prisma.interviewChange.findMany.mockResolvedValue([
        {
          id: 'ch1',
          fromScheduledAt: null,
          toScheduledAt: T0,
          fromTimeSet: false,
          toTimeSet: true,
          fromStatus: null,
          toStatus: 'SCHEDULED',
          note: null,
          rescheduleSide: null,
          result: null,
          changedDetails: [],
          fromLocation: null,
          toLocation: null,
          fromInterviewerName: null,
          toInterviewerName: null,
          fromNotes: null,
          toNotes: null,
          fromMode: null,
          toMode: null,
          changedBy: { id: ME, name: 'Deepa' },
          createdAt: T1,
        },
      ]);
      prisma.interviewChange.count.mockResolvedValue(11);
      const page = await service(prisma).changes(caller(), INTERVIEW, {
        page: 2,
        pageSize: 10,
      });
      expect(prisma.interviewChange.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { interviewId: INTERVIEW },
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          skip: 10,
          take: 10,
        }),
      );
      expect(prisma.interviewChange.count).toHaveBeenCalledWith({
        where: { interviewId: INTERVIEW },
      });
      expect(page.total).toBe(11);
      expect(page.items[0]).toMatchObject({
        id: 'ch1',
        fromScheduledAt: null,
        toScheduledAt: T0.toISOString(),
        createdAt: T1.toISOString(),
      });
    });
  });
});

describe('InterviewsService.lineupBreakdown: caps and weeks', () => {
  const who = {
    agencyId: '00000000-0000-4000-8000-000000000001',
    id: ME,
    role: 'RECRUITER' as Role,
  };
  const query = (by: 'DAY' | 'WEEK' | 'RECRUITER') =>
    ({ by, page: 1, pageSize: 20 }) as Parameters<
      InterviewsService['lineupBreakdown']
    >[1];
  const rows = (n: number) =>
    Array.from({ length: n }, () => ({
      scheduledAt: new Date('2026-11-20T05:00:00Z'),
      originalScheduledAt: null,
    }));
  let warn: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => {});
  });
  afterEach(() => warn.mockRestore());

  it('refuses more than the interview cap in the Rescheduled read too, with a log line', async () => {
    const findMany = vi
      .fn()
      .mockResolvedValueOnce(rows(1))
      .mockResolvedValueOnce(rows(BREAKDOWN_MAX_INTERVIEWS + 1));
    await expect(
      service({ interview: { findMany } }).lineupBreakdown(who, query('DAY')),
    ).rejects.toThrow(new UnprocessableEntityException(BREAKDOWN_TOO_BIG));
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it('reads one row past the cap to know it was passed, and accepts exactly the cap', async () => {
    const findMany = vi.fn().mockResolvedValue(rows(BREAKDOWN_MAX_INTERVIEWS));
    const out = await service({ interview: { findMany } }).lineupBreakdown(
      who,
      query('DAY'),
    );
    expect(findMany.mock.calls[0]?.[0].take).toBe(BREAKDOWN_MAX_INTERVIEWS + 1);
    expect(out.fresh).toBe(BREAKDOWN_MAX_INTERVIEWS);
    expect(out.rescheduled).toBe(BREAKDOWN_MAX_INTERVIEWS);
    expect(warn).not.toHaveBeenCalled();
  });

  it('logs the refusal when the day report is too big', async () => {
    const findMany = vi
      .fn()
      .mockResolvedValue(rows(BREAKDOWN_MAX_INTERVIEWS + 1));
    await expect(
      service({ interview: { findMany } }).lineupBreakdown(who, query('WEEK')),
    ).rejects.toThrow(BREAKDOWN_TOO_BIG);
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it('groups by India week (Monday first) and day, oldest week first', async () => {
    // 6 Dec 2026 is a Sunday: 20:00 UTC on it is Monday 7 Dec in India.
    const findMany = vi
      .fn()
      .mockResolvedValueOnce([
        {
          scheduledAt: new Date('2026-12-06T20:00:00Z'),
          originalScheduledAt: null,
        },
        {
          scheduledAt: new Date('2026-12-06T05:00:00Z'),
          originalScheduledAt: null,
        },
      ])
      .mockResolvedValueOnce([
        {
          scheduledAt: new Date('2026-12-09T05:00:00Z'),
          originalScheduledAt: new Date('2026-11-01T05:00:00Z'),
        },
      ]);
    const week = await service({ interview: { findMany } }).lineupBreakdown(
      who,
      query('WEEK'),
    );
    expect(week.items).toEqual([
      {
        id: '2026-11-30',
        label: '2026-11-30',
        fresh: 1,
        rescheduled: 0,
        total: 1,
      },
      {
        id: '2026-12-07',
        label: '2026-12-07',
        fresh: 1,
        rescheduled: 1,
        total: 2,
      },
    ]);
    expect(week).toMatchObject({ fresh: 2, rescheduled: 1, total: 3 });
  });

  it('reads submissions for the people groupings in chunks of 1000 ids', async () => {
    const groups = Array.from(
      { length: BREAKDOWN_MAX_SUBMISSIONS },
      (_, i) => ({
        submissionId: `s${i}`,
        _count: { _all: 1 },
      }),
    );
    const groupBy = vi
      .fn()
      .mockResolvedValueOnce(groups)
      .mockResolvedValueOnce([]);
    const findMany = vi.fn().mockResolvedValue([]);
    const out = await service({
      interview: { groupBy },
      submission: { findMany },
    }).lineupBreakdown(who, query('RECRUITER'));
    expect(groupBy.mock.calls[0]?.[0].take).toBe(BREAKDOWN_MAX_SUBMISSIONS + 1);
    expect(findMany).toHaveBeenCalledTimes(5);
    for (const call of findMany.mock.calls) {
      expect(call[0].where.id.in.length).toBeLessThanOrEqual(1000);
    }
    // Submissions not found (gone since) add no row.
    expect(out).toEqual({
      by: 'RECRUITER',
      items: [],
      fresh: 0,
      rescheduled: 0,
      total: 0,
    });
    expect(warn).not.toHaveBeenCalled();
  });

  it('logs and refuses a people grouping over the submission cap', async () => {
    const groupBy = vi.fn().mockResolvedValue(
      Array.from({ length: BREAKDOWN_MAX_SUBMISSIONS + 1 }, (_, i) => ({
        submissionId: `s${i}`,
        _count: { _all: 1 },
      })),
    );
    await expect(
      service({ interview: { groupBy } }).lineupBreakdown(
        who,
        query('RECRUITER'),
      ),
    ).rejects.toThrow(new UnprocessableEntityException(BREAKDOWN_TOO_BIG));
    expect(warn).toHaveBeenCalledTimes(1);
  });
});

// ---------------------------------------------------------------------------------------------
// Pure helpers: India day edges, ties and boundaries (r2-19 gaps).
// ---------------------------------------------------------------------------------------------

describe('timeOnlyAdded: the India day, not the UTC day', () => {
  // 05 Dec 20:00 UTC is already 6 Dec 01:30 in India: a UTC-day comparison would call 09:00 IST on 6 Dec another day.
  const dayOnly = {
    scheduledAt: new Date('2026-12-05T20:00:00.000Z'),
    timeSet: false,
  };

  it('counts a time on the same India day as added even when the UTC dates differ', () => {
    const next = interviewTime('2026-12-06T09:00:00+05:30');
    expect(next.at.toISOString().slice(0, 10)).toBe('2026-12-06');
    expect(dayOnly.scheduledAt.toISOString().slice(0, 10)).toBe('2026-12-05');
    expect(timeOnlyAdded(dayOnly, next)).toBe(true);
  });

  it('does not count the next India day, nor the previous one', () => {
    expect(
      timeOnlyAdded(dayOnly, interviewTime('2026-12-07T09:00:00+05:30')),
    ).toBe(false);
    expect(
      timeOnlyAdded(dayOnly, interviewTime('2026-12-05T23:30:00+05:30')),
    ).toBe(false);
  });

  it('counts the last minute of the India day (23:59 IST is 18:29 UTC the same date)', () => {
    expect(
      timeOnlyAdded(dayOnly, interviewTime('2026-12-06T23:59:00+05:30')),
    ).toBe(true);
  });
});

describe('noShowRecorded: every branch', () => {
  it.each([
    [false, true, 'NO_SHOW', true],
    [true, true, 'NO_SHOW', false],
    [false, false, 'NO_SHOW', false],
    [false, true, 'CANCELLED', false],
    [false, true, 'COMPLETED', false],
    [false, true, 'SCHEDULED', false],
  ] as const)(
    'moved=%s statusChanged=%s status=%s gives %s',
    (moved, statusChanged, status, expected) => {
      expect(noShowRecorded(moved, statusChanged, status)).toBe(expected);
    },
  );
});

describe('tallyBreakdown: ties and folding', () => {
  it('folds three entries of one group into one row whose total is the sum', () => {
    const a = { id: 'a', label: 'A' };
    expect(
      tallyBreakdown([
        { dimension: a, fresh: 1, rescheduled: 2 },
        { dimension: a, fresh: 3, rescheduled: 0 },
        { dimension: a, fresh: 0, rescheduled: 0 },
      ]),
    ).toEqual([{ id: 'a', label: 'A', fresh: 4, rescheduled: 2, total: 6 }]);
  });

  it('sorts equal totals by label, whatever the order they came in', () => {
    const rows = tallyBreakdown([
      { dimension: { id: '3', label: 'Charu' }, fresh: 2, rescheduled: 0 },
      { dimension: { id: '1', label: 'Asha' }, fresh: 1, rescheduled: 1 },
      { dimension: { id: '2', label: 'Bina' }, fresh: 0, rescheduled: 2 },
      { dimension: { id: '4', label: 'Zed' }, fresh: 9, rescheduled: 0 },
    ]);
    expect(rows.map((r) => r.label)).toEqual(['Zed', 'Asha', 'Bina', 'Charu']);
  });

  it('keeps a group with zero counts as a row of zeros', () => {
    expect(
      tallyBreakdown([
        { dimension: { id: 'z', label: 'Z' }, fresh: 0, rescheduled: 0 },
      ]),
    ).toEqual([{ id: 'z', label: 'Z', fresh: 0, rescheduled: 0, total: 0 }]);
  });
});

describe('lineupWhere: the kept history at the day boundary', () => {
  const status = { in: ['SCHEDULED', 'NO_SHOW', 'COMPLETED'] };
  const todayStart = new Date('2026-12-06T00:00:00.000Z');
  const rule = { ...DEFAULT_LINEUP_RULE, todayStart };
  const fresh = (r: object) => ({
    OR: [
      { originalScheduledAt: r },
      { originalScheduledAt: null, scheduledAt: r },
    ],
  });

  it('adds no history for a range whose first day is exactly today', () => {
    const range = { gte: todayStart, lt: new Date('2026-12-07T00:00:00.000Z') };
    expect(lineupWhere('FRESH', range, rule)).toEqual({
      status,
      ...fresh(range),
    });
  });

  it('keeps one history clause when the range starts a day before today', () => {
    const gte = new Date('2026-12-05T00:00:00.000Z');
    const range = { gte, lt: new Date('2026-12-07T00:00:00.000Z') };
    expect(lineupWhere('FRESH', range, rule)).toEqual({
      OR: [{ status, ...fresh(range) }, fresh({ gte, lt: todayStart })],
    });
  });

  it('cuts history at the range end when it ends before today', () => {
    const range = {
      gte: new Date('2026-12-01T00:00:00.000Z'),
      lt: new Date('2026-12-03T00:00:00.000Z'),
    };
    expect(lineupWhere('RESCHEDULED', range, rule)).toEqual({
      OR: [
        { status, rescheduleCount: { gt: 0 }, scheduledAt: range },
        { rescheduleCount: { gt: 0 }, scheduledAt: range },
      ],
    });
  });
});

describe('postInterviewOutcome (T-2469, D-22469)', () => {
  it.each([
    ['SELECTED', 'SELECTED'],
    ['REJECTED', 'REJECTED'],
    ['NOT_INTERESTED', 'REJECTED'],
    ['HOLD', 'SHORTLISTED'],
  ] as const)('a %s result sets %s, whatever the round', (result, outcome) => {
    for (const round of [1, 2, 3]) {
      expect(
        postInterviewOutcome({
          round,
          status: 'COMPLETED',
          statusChanged: true,
          result,
        }),
      ).toBe(outcome);
    }
    // A result recorded on a round already Completed still sets it.
    expect(
      postInterviewOutcome({
        round: 1,
        status: 'COMPLETED',
        statusChanged: false,
        result,
      }),
    ).toBe(outcome);
  });

  it.each([
    [1, 'FIRST_ROUND_DONE'],
    [2, 'SECOND_ROUND_DONE'],
    [3, 'INTERVIEW_DONE'],
    [7, 'INTERVIEW_DONE'],
  ] as const)(
    'a round %i completed with no result sets %s',
    (round, outcome) => {
      expect(
        postInterviewOutcome({
          round,
          status: 'COMPLETED',
          statusChanged: true,
          result: undefined,
        }),
      ).toBe(outcome);
    },
  );

  it('sets nothing for No show, Cancelled, Scheduled or a change that leaves Completed as it was', () => {
    for (const status of ['NO_SHOW', 'CANCELLED', 'SCHEDULED'] as const) {
      expect(
        postInterviewOutcome({
          round: 1,
          status,
          statusChanged: true,
          result: undefined,
        }),
      ).toBeNull();
    }
    expect(
      postInterviewOutcome({
        round: 1,
        status: 'COMPLETED',
        statusChanged: false,
        result: undefined,
      }),
    ).toBeNull();
  });
});

describe('InterviewsService.update: the post-interview outcome (T-2469, D-22469)', () => {
  beforeEach(() => {
    vi.mocked(assertMoveAllowed).mockReset().mockResolvedValue(undefined);
    vi.mocked(assertOutcomeDecider).mockReset().mockResolvedValue(undefined);
    vi.mocked(changeStage).mockReset().mockResolvedValue(undefined);
    vi.mocked(raiseStageRequest).mockReset().mockResolvedValue('request-1');
  });

  it.each([
    ['SELECTED', 'SELECTED', 'Selected'],
    ['REJECTED', 'REJECTED', 'Rejected'],
    ['NOT_INTERESTED', 'REJECTED', 'Rejected'],
    ['HOLD', 'SHORTLISTED', 'Shortlisted'],
  ] as const)(
    'a %s result sets %s in the update transaction, logs it, and leaves the stage to the result move',
    async (result, outcome, label) => {
      const { prisma, tx, order } = mock({
        pipeline: { stage: 'INTERVIEW_COMPLETED' },
      });
      await service(prisma).update(caller('BOSS'), INTERVIEW, {
        result,
        note: 'Reason',
      } as UpdateDto);
      expect(prisma.$transaction).toHaveBeenCalledTimes(1);
      expect(tx.submission.updateMany).toHaveBeenCalledWith({
        where: { id: SUBMISSION, postInterviewStatus: null },
        data: { postInterviewStatus: outcome },
      });
      expect(tx.submissionPostInterviewChange.create).toHaveBeenCalledWith({
        data: {
          submissionId: SUBMISSION,
          fromStatus: null,
          toStatus: outcome,
          changedById: ME,
          // The typed reason is Lineups' reason of the status (T-2509).
          note: `Round 2: ${label}. Reason`,
        },
      });
      // The stage moves only through the result's own move, never through the outcome write.
      expect(changeStage).toHaveBeenCalledTimes(1);
      expect(order).not.toContain('move stage');
      expect(order.indexOf('change log')).toBeLessThan(
        order.indexOf('set outcome'),
      );
    },
  );

  it.each([
    ['RECRUITER', 'SELECTED'],
    ['RECRUITER', 'REJECTED'],
    ['RECRUITER', 'NOT_INTERESTED'],
    ['TL', 'SELECTED'],
    ['TL', 'REJECTED'],
    ['TL', 'NOT_INTERESTED'],
  ] as const)(
    "a %s's %s result on a completed round raises the request with the outcome and does not set it yet (T-2479, T-2516)",
    async (role, result) => {
      const { prisma, tx } = mock({
        pipeline: { stage: 'INTERVIEW_COMPLETED' },
        current: interviewRow({ status: 'COMPLETED' }),
      });
      await service(prisma).update(caller(role), INTERVIEW, {
        result,
        note: 'Reason',
      } as UpdateDto);
      expect(raiseStageRequest).toHaveBeenCalledTimes(1);
      expect(vi.mocked(raiseStageRequest).mock.calls[0]?.[1]).toMatchObject({
        submissionId: SUBMISSION,
        postInterviewStatus: INTERVIEW_RESULT_POST_STATUS[result],
      });
      expect(changeStage).not.toHaveBeenCalled();
      expect(tx.submission.updateMany).not.toHaveBeenCalled();
      expect(tx.submissionPostInterviewChange.create).not.toHaveBeenCalled();
    },
  );

  it("a Recruiter's result that completes the round sets the round done now and leaves the result outcome to the approval", async () => {
    const { prisma, tx } = mock({
      pipeline: { stage: 'INTERVIEW_SCHEDULED' },
      current: interviewRow({ round: 1 }),
    });
    await service(prisma).update(caller('RECRUITER'), INTERVIEW, {
      status: 'COMPLETED',
      result: 'SELECTED',
    } as UpdateDto);
    expect(tx.submission.updateMany).toHaveBeenCalledTimes(1);
    expect(tx.submission.updateMany).toHaveBeenCalledWith({
      where: { id: SUBMISSION, postInterviewStatus: null },
      data: { postInterviewStatus: 'FIRST_ROUND_DONE' },
    });
    expect(tx.submissionPostInterviewChange.create).toHaveBeenCalledWith({
      data: {
        submissionId: SUBMISSION,
        fromStatus: null,
        toStatus: 'FIRST_ROUND_DONE',
        changedById: STAFF,
        note: 'Round 1: 1st round done.',
      },
    });
    expect(vi.mocked(raiseStageRequest).mock.calls[0]?.[1]).toMatchObject({
      postInterviewStatus: 'SELECTED',
    });
  });

  it("a Manager's result still sets the outcome at once and raises no request", async () => {
    const { prisma, tx } = mock({ pipeline: { stage: 'INTERVIEW_COMPLETED' } });
    await service(prisma).update(caller('MANAGER'), INTERVIEW, {
      result: 'SELECTED',
    } as UpdateDto);
    expect(raiseStageRequest).not.toHaveBeenCalled();
    expect(tx.submission.updateMany).toHaveBeenCalledWith({
      where: { id: SUBMISSION, postInterviewStatus: null },
      data: { postInterviewStatus: 'SELECTED' },
    });
  });

  it("a Recruiter's No show raises the drop request with no outcome", async () => {
    const { prisma, tx } = mock({ pipeline: { stage: 'INTERVIEW_SCHEDULED' } });
    await service(prisma).update(
      caller('RECRUITER'),
      INTERVIEW,
      updateDto({ status: 'NO_SHOW' }),
    );
    expect(vi.mocked(raiseStageRequest).mock.calls[0]?.[1]).toMatchObject({
      postInterviewStatus: null,
    });
    expect(tx.submissionPostInterviewChange.create).not.toHaveBeenCalled();
  });

  it.each([
    [1, 'FIRST_ROUND_DONE', '1st round done'],
    [2, 'SECOND_ROUND_DONE', '2nd round done'],
    [3, 'INTERVIEW_DONE', 'Interview done'],
  ] as const)(
    'Completed with no result on round %i sets %s and still advances the stage',
    async (round, outcome, label) => {
      const { prisma, tx, order } = mock({
        lockedStage: 'INTERVIEW_SCHEDULED',
        current: interviewRow({ round }),
      });
      await service(prisma).update(
        caller(),
        INTERVIEW,
        updateDto({ status: 'COMPLETED' }),
      );
      expect(tx.submissionPostInterviewChange.create).toHaveBeenCalledWith({
        data: {
          submissionId: SUBMISSION,
          fromStatus: null,
          toStatus: outcome,
          changedById: ME,
          note: `Round ${round}: ${label}. Noted`,
        },
      });
      expect(order).toContain('move stage');
      expect(tx.submissionStageChange.create).toHaveBeenCalledTimes(1);
    },
  );

  it('replaces an earlier outcome and logs the one it had', async () => {
    const { prisma, tx } = mock({
      pipeline: { stage: 'INTERVIEW_COMPLETED' },
      outcome: 'HR_SELECT',
    });
    await service(prisma).update(caller('BOSS'), INTERVIEW, {
      result: 'HOLD',
      note: 'Client to decide',
    } as UpdateDto);
    expect(tx.submission.updateMany).toHaveBeenCalledWith({
      where: { id: SUBMISSION, postInterviewStatus: 'HR_SELECT' },
      data: { postInterviewStatus: 'SHORTLISTED' },
    });
    expect(
      tx.submissionPostInterviewChange.create.mock.calls[0]?.[0].data,
    ).toMatchObject({ fromStatus: 'HR_SELECT', toStatus: 'SHORTLISTED' });
  });

  it('writes nothing when the submission already has that outcome', async () => {
    const { prisma, tx } = mock({
      pipeline: { stage: 'INTERVIEW_COMPLETED' },
      outcome: 'SELECTED',
    });
    await service(prisma).update(caller('BOSS'), INTERVIEW, {
      result: 'SELECTED',
    } as UpdateDto);
    expect(tx.submission.updateMany).not.toHaveBeenCalled();
    expect(tx.submissionPostInterviewChange.create).not.toHaveBeenCalled();
  });

  it.each(['NO_SHOW', 'CANCELLED'] as const)(
    'a change to %s sets no outcome',
    async (status) => {
      const { prisma, tx } = mock({
        pipeline: { stage: 'INTERVIEW_SCHEDULED' },
      });
      await service(prisma).update(
        caller('BOSS'),
        INTERVIEW,
        updateDto({ status }),
      );
      expect(tx.submissionPostInterviewChange.create).not.toHaveBeenCalled();
      expect(order(tx)).not.toContain('read outcome');
    },
  );

  it('a reschedule sets no outcome', async () => {
    const { prisma, tx } = mock();
    await service(prisma).update(
      caller(),
      INTERVIEW,
      updateDto({ scheduledAt: T1.toISOString() }),
    );
    expect(tx.submissionPostInterviewChange.create).not.toHaveBeenCalled();
  });
});

/** The statements the mock's submission reads recorded, by their select. */
function order(tx: ReturnType<typeof mock>['tx']): string[] {
  return tx.submission.findUniqueOrThrow.mock.calls.map((call) =>
    (call[0] as { select: Record<string, boolean> }).select.postInterviewStatus
      ? 'read outcome'
      : 'read stage',
  );
}

describe('interviewPhaseWhere and preAttendanceWhere (T-2470)', () => {
  it('keeps Scheduled and No show before attendance, Completed after, and Cancelled in neither', () => {
    expect(interviewPhaseWhere('PRE_ATTENDANCE')).toEqual({
      status: { in: ['SCHEDULED', 'NO_SHOW'] },
      NOT: ON_LINEUPS_INSTEAD,
    });
    expect(interviewPhaseWhere('ATTENDED')).toEqual({
      status: { in: ['COMPLETED'] },
    });
  });

  it('splits the Interviews tab into Scheduled, Rescheduled and Not attended, without overlap', () => {
    expect(preAttendanceWhere('SCHEDULED')).toEqual({
      status: 'SCHEDULED',
      rescheduleCount: 0,
      NOT: ON_LINEUPS_INSTEAD,
    });
    expect(preAttendanceWhere('RESCHEDULED')).toEqual({
      status: 'SCHEDULED',
      rescheduleCount: { gt: 0 },
      NOT: ON_LINEUPS_INSTEAD,
    });
    expect(preAttendanceWhere('NO_SHOW')).toEqual({
      status: 'NO_SHOW',
      NOT: ON_LINEUPS_INSTEAD,
    });
  });

  it('gives Cancelled only the latest cancelled round of a live candidate with no other round, off Lineups (T-2560)', () => {
    const where = preAttendanceWhere('CANCELLED');
    expect(where).toMatchObject({
      status: 'CANCELLED',
      submission: {
        stage: { not: 'DROPPED' },
        interviews: { none: { status: { not: 'CANCELLED' } } },
        NOT: LINEUP_ROW,
      },
    });
    const latest = where.OR as Prisma.InterviewWhereInput[];
    expect(latest).toHaveLength(MAX_ROUND);
    expect(latest[0]).toEqual({
      round: 1,
      submission: { interviews: { none: { round: { gt: 1 } } } },
    });
    expect(latest.at(-1)).toEqual({
      round: MAX_ROUND,
      submission: { interviews: { none: { round: { gt: MAX_ROUND } } } },
    });
  });

  it('adds phase, the tab and the post-interview outcome to the list where, next to the scope and the live rule', async () => {
    const prisma = {
      interview: {
        findMany: vi.fn().mockResolvedValue([]),
        count: vi.fn().mockResolvedValue(0),
      },
      interviewChange: {
        findMany: vi.fn().mockResolvedValue([]),
        fields: CHANGE_FIELDS,
      },
      $transaction: vi
        .fn()
        .mockImplementation(async (ops: Promise<unknown>[]) =>
          Promise.all(ops),
        ),
    };
    await service(prisma).list(caller('TL'), {
      page: 1,
      pageSize: 20,
      phase: 'PRE_ATTENDANCE',
      preAttendance: 'RESCHEDULED',
      postInterviewStatus: 'HR_SELECT',
    } as ListInterviewsQuery);
    const findMany = prisma.interview.findMany.mock.calls[0]?.[0];
    expect(findMany.where.AND).toEqual([
      interviewScope(caller('TL')),
      { submission: LIVE_SUBMISSION },
      {
        status: { in: ['SCHEDULED', 'NO_SHOW'] },
        NOT: ON_LINEUPS_INSTEAD,
      },
      {
        status: 'SCHEDULED',
        rescheduleCount: { gt: 0 },
        NOT: ON_LINEUPS_INSTEAD,
      },
      { submission: { postInterviewStatus: 'HR_SELECT' } },
    ]);
    expect(prisma.interview.count.mock.calls[0]?.[0].where).toEqual(
      findMany.where,
    );
  });
});

describe('the line-up sheet keeps attended rounds (T-2469, D-22469)', () => {
  const listPrisma = () => ({
    submission: { findMany: vi.fn().mockResolvedValue([]) },
    interview: {
      findMany: vi.fn().mockResolvedValue([]),
      count: vi.fn().mockResolvedValue(0),
    },
    interviewChange: {
      findMany: vi.fn().mockResolvedValue([]),
      fields: CHANGE_FIELDS,
    },
    submissionPostInterviewChange: { findMany: vi.fn().mockResolvedValue([]) },
    $transaction: vi
      .fn()
      .mockImplementation(async (ops: Promise<unknown>[]) => Promise.all(ops)),
  });
  const withSetting = (prisma: object, lineupStatuses: string | undefined) =>
    new InterviewsService(
      prisma as unknown as PrismaService,
      {
        get: vi
          .fn()
          .mockImplementation(async (key: string) =>
            key === 'interviews.lineupStatuses'
              ? (lineupStatuses ??
                APP_SETTINGS['interviews.lineupStatuses'].default)
              : true,
          ),
      } as unknown as AppSettingsService,
      { send: vi.fn() } as unknown as SelectedConfirmationService,
    );

  it('defaults the line-up statuses to Scheduled, No show and Completed', () => {
    expect(APP_SETTINGS['interviews.lineupStatuses'].default).toBe(
      'openAndCompleted',
    );
    expect(DEFAULT_LINEUP_RULE.statuses).toEqual([
      'SCHEDULED',
      'NO_SHOW',
      'COMPLETED',
    ]);
  });

  it('lists a round marked Completed today on the Fresh sheet under the default setting', async () => {
    const prisma = listPrisma();
    const today = indiaDay(new Date());
    await withSetting(prisma, undefined).list(caller('TL'), {
      page: 1,
      pageSize: 20,
      lineup: 'FRESH',
      from: today,
      to: today,
    } as ListInterviewsQuery);
    const where = prisma.interview.findMany.mock.calls[0]?.[0].where;
    const range = {
      gte: indiaDayStart(today),
      lt: indiaDayStart(addDays(today, 1)),
    };
    expect(where.AND).toEqual([
      interviewScope(caller('TL')),
      { submission: LIVE_SUBMISSION },
      {
        status: { in: ['SCHEDULED', 'NO_SHOW', 'COMPLETED'] },
        OR: [
          { originalScheduledAt: range },
          { originalScheduledAt: null, scheduledAt: range },
        ],
      },
    ]);
  });

  it('keeps an agency that chose Scheduled and No show to its choice', async () => {
    const prisma = listPrisma();
    const today = indiaDay(new Date());
    await withSetting(prisma, 'open').list(caller('TL'), {
      page: 1,
      pageSize: 20,
      lineup: 'RESCHEDULED',
      from: today,
      to: today,
    } as ListInterviewsQuery);
    const where = prisma.interview.findMany.mock.calls[0]?.[0].where;
    expect(where.AND[2].status).toEqual({ in: ['SCHEDULED', 'NO_SHOW'] });
  });
});

describe('InterviewsService.update: rebooking a No show (T-2509, D-22509)', () => {
  beforeEach(() => {
    vi.mocked(assertMoveAllowed).mockReset().mockResolvedValue(undefined);
    vi.mocked(assertOutcomeDecider).mockReset().mockResolvedValue(undefined);
    vi.mocked(changeStage).mockReset().mockResolvedValue(undefined);
    vi.mocked(raiseStageRequest).mockReset().mockResolvedValue('request-1');
  });

  const missed = interviewRow({ status: 'NO_SHOW' });
  const NOTE = 'Round 2: Not attended. Phone switched off';
  const rebook = (over: Partial<UpdateDto> = {}) =>
    updateDto({ scheduledAt: T1.toISOString(), note: ' Now free ', ...over });
  const dropped = (over: Parameters<typeof mock>[0] = {}) =>
    mock({
      current: missed,
      lockedStage: 'DROPPED',
      lockedStatus: 'NO_SHOW',
      drop: { toStatus: 'NO_SHOW', note: NOTE },
      ...over,
    });

  it.each(['BOSS', 'MANAGER', 'TL', 'RECRUITER'] as const)(
    'a %s gives the round a new date: Scheduled, and the candidate its No show dropped comes back in the same transaction',
    async (role) => {
      const { prisma, tx, order } = dropped();
      vi.mocked(changeStage).mockImplementation(async () => {
        order.push('change stage');
      });
      await service(prisma).update(caller(role), INTERVIEW, rebook());
      expect(
        prisma.interview.findFirst.mock.calls[0]?.[0].where.AND[1],
      ).toEqual(interviewWriteScope(caller(role)));
      expect(tx.interview.updateMany.mock.calls[0]?.[0].data).toMatchObject({
        scheduledAt: T1,
        status: 'SCHEDULED',
        rescheduleCount: { increment: 1 },
      });
      expect(assertMoveAllowed).toHaveBeenCalledWith(tx, {
        submissionId: SUBMISSION,
        from: 'DROPPED',
        to: 'INTERVIEW_SCHEDULED',
        note: 'Now free',
      });
      expect(changeStage).toHaveBeenCalledTimes(1);
      expect(changeStage).toHaveBeenCalledWith(tx, {
        submissionId: SUBMISSION,
        from: 'DROPPED',
        to: 'INTERVIEW_SCHEDULED',
        status: null,
        note: 'Round 2 rescheduled. Now free',
        changedById: caller(role).id,
      });
      expect(raiseStageRequest).not.toHaveBeenCalled();
      expect(prisma.$transaction).toHaveBeenCalledTimes(1);
      expect(order.indexOf('lock')).toBeLessThan(
        order.indexOf('update interview'),
      );
      expect(order.indexOf('change log')).toBeLessThan(
        order.indexOf('change stage'),
      );
    },
  );

  it('takes back an earlier Selected outcome with the return, and asks nobody even after joining (T-2547)', async () => {
    const { prisma, tx } = dropped({
      outcome: 'SELECTED',
      leftRound: { round: 1, result: 'SELECTED' },
      pipeline: { stage: 'DROPPED', status: 'NO_SHOW', joinedMoves: 1 },
    });
    await service(prisma).update(caller('RECRUITER'), INTERVIEW, rebook());
    expect(changeStage).toHaveBeenCalledTimes(1);
    expect(raiseStageRequest).not.toHaveBeenCalled();
    expect(
      tx.submissionPostInterviewChange.create.mock.calls[0]?.[0].data,
    ).toEqual({
      submissionId: SUBMISSION,
      fromStatus: 'SELECTED',
      toStatus: 'FIRST_ROUND_DONE',
      changedById: caller('RECRUITER').id,
      note: 'Round 1: 1st round done. Now free',
    });
  });

  it.each([
    ['another reason', { lockedStatus: 'REJECTED' }],
    ['no status', { lockedStatus: null }],
    [
      'a person who chose Not attended',
      { drop: { toStatus: 'NO_SHOW', note: 'Never answers' } },
    ],
    [
      'the No show of another round',
      { drop: { toStatus: 'NO_SHOW', note: 'Round 1: Not attended. Ill' } },
    ],
    ['nothing in the stage log', { drop: null }],
  ])('refuses when the candidate was dropped by %s', async (_, over) => {
    const { prisma, tx } = dropped(over);
    await expect(
      service(prisma).update(caller('BOSS'), INTERVIEW, rebook()),
    ).rejects.toThrow(new BadRequestException(DROPPED_UPDATE));
    expect(tx.interview.updateMany).not.toHaveBeenCalled();
    expect(changeStage).not.toHaveBeenCalled();
  });

  it.each([
    ['the status is picked as Not attended', rebook({ status: 'NO_SHOW' })],
    ['the status is picked as Completed', rebook({ status: 'COMPLETED' })],
    ['no new time is given', updateDto({ status: 'SCHEDULED' })],
  ])('keeps the drop and refuses when %s', async (_, dto) => {
    const { prisma } = dropped();
    await expect(
      service(prisma).update(caller('BOSS'), INTERVIEW, dto),
    ).rejects.toThrow(new BadRequestException(DROPPED_UPDATE));
    expect(changeStage).not.toHaveBeenCalled();
  });

  it('refuses a round that was not a No show, whatever dropped the candidate', async () => {
    const { prisma } = dropped({ current: interviewRow() });
    await expect(
      service(prisma).update(caller('BOSS'), INTERVIEW, rebook()),
    ).rejects.toThrow(new BadRequestException(DROPPED_UPDATE));
  });

  it("is refused by the agency's pipeline rules, and writes nothing", async () => {
    const { prisma, tx } = dropped();
    const refusal = new BadRequestException('Interview scheduled is off.');
    vi.mocked(assertMoveAllowed).mockRejectedValue(refusal);
    await expect(
      service(prisma).update(caller('BOSS'), INTERVIEW, rebook()),
    ).rejects.toBe(refusal);
    expect(tx.interview.updateMany).not.toHaveBeenCalled();
  });

  it('is 409 with its own sentence when the candidate is on the job again, not the pending-request one', async () => {
    const { prisma } = dropped();
    vi.mocked(changeStage).mockRejectedValue(
      new Prisma.PrismaClientKnownRequestError('unique', {
        code: 'P2002',
        clientVersion: 'test',
      }),
    );
    await expect(
      service(prisma).update(caller('BOSS'), INTERVIEW, rebook()),
    ).rejects.toThrow(new ConflictException(ALREADY_BACK));
  });

  it('rethrows any other error of the stage move', async () => {
    const { prisma } = dropped();
    const failure = new Error('connection lost');
    vi.mocked(changeStage).mockRejectedValue(failure);
    await expect(
      service(prisma).update(caller('BOSS'), INTERVIEW, rebook()),
    ).rejects.toBe(failure);
  });

  describe("a Recruiter's drop request still waiting", () => {
    const waiting = (over: Parameters<typeof mock>[0] = {}) =>
      mock({
        current: missed,
        lockedStage: 'INTERVIEW_SCHEDULED',
        noShowRequest: NOTE,
        ...over,
      });

    it('is cancelled with an audit row when the round is rebooked', async () => {
      const { prisma, tx } = waiting();
      await service(prisma).update(caller('TL'), INTERVIEW, rebook());
      expect(tx.stageChangeRequest.findFirst.mock.calls[0]?.[0].where).toEqual({
        submissionId: SUBMISSION,
        status: 'PENDING',
        OR: [{ toStage: 'DROPPED', toStatus: 'NO_SHOW' }],
      });
      expect(tx.stageChangeRequest.updateMany).toHaveBeenCalledWith({
        where: { id: 'REQ-1', status: 'PENDING' },
        data: { status: 'CANCELLED' },
      });
      expect(tx.stageRequestStatusChange.create).toHaveBeenCalledWith({
        data: {
          requestId: 'REQ-1',
          fromStatus: 'PENDING',
          toStatus: 'CANCELLED',
          changedById: STAFF,
          note: 'Round 2 is no longer Not attended. Now free',
        },
      });
      expect(changeStage).not.toHaveBeenCalled();
    });

    it('is cancelled when the No show is taken back without a new date', async () => {
      const { prisma, tx } = waiting();
      await service(prisma).update(
        caller('TL'),
        INTERVIEW,
        updateDto({ status: 'SCHEDULED' }),
      );
      expect(
        tx.stageRequestStatusChange.create.mock.calls[0]?.[0].data.note,
      ).toBe('Round 2 is no longer Not attended.');
    });

    it.each([
      ['the round stays Not attended', rebook({ status: 'NO_SHOW' }), missed],
      ['the round is cancelled', updateDto({ status: 'CANCELLED' }), missed],
      ['the round was never missed', rebook(), interviewRow()],
    ])('is not looked for when %s', async (_, dto, current) => {
      const { prisma, tx } = waiting({ current });
      await service(prisma).update(caller('TL'), INTERVIEW, dto);
      expect(tx.stageChangeRequest.updateMany).not.toHaveBeenCalled();
    });
  });
});

describe('InterviewsService.update: undoing a completed round (T-2509, D-22509)', () => {
  beforeEach(() => {
    vi.mocked(assertMoveAllowed).mockReset().mockResolvedValue(undefined);
    vi.mocked(assertOutcomeDecider).mockReset().mockResolvedValue(undefined);
    vi.mocked(changeStage).mockReset().mockResolvedValue(undefined);
  });
  const done = (over: Parameters<typeof mock>[0] = {}) =>
    mock({
      current: interviewRow({ status: 'COMPLETED' }),
      lockedStage: 'INTERVIEW_COMPLETED',
      pipeline: { stage: 'SELECTED' },
      outcome: 'SECOND_ROUND_DONE',
      latestOutcome: {
        toStatus: 'SECOND_ROUND_DONE',
        note: 'Round 2: 2nd round done. Came on time',
      },
      ...over,
    });

  it.each([
    ['SCHEDULED', 'Scheduled'],
    ['NO_SHOW', 'Not attended'],
    ['CANCELLED', 'Cancelled'],
  ] as const)(
    'set to %s clears the outcome of the only completed round and logs it',
    async (status, label) => {
      const { prisma, tx } = done();
      await service(prisma).update(
        caller('BOSS'),
        INTERVIEW,
        updateDto({ status, note: 'Wrong row' }),
      );
      expect(tx.submission.updateMany).toHaveBeenCalledWith({
        where: { id: SUBMISSION, postInterviewStatus: 'SECOND_ROUND_DONE' },
        data: { postInterviewStatus: null },
      });
      expect(tx.submissionPostInterviewChange.create).toHaveBeenCalledWith({
        data: {
          submissionId: SUBMISSION,
          fromStatus: 'SECOND_ROUND_DONE',
          toStatus: null,
          changedById: ME,
          note: `Round 2 was changed from Completed to ${label}. Wrong row`,
        },
      });
    },
  );

  it.each(['SCHEDULED', 'CANCELLED'] as const)(
    'set to %s cancels the pending request of its result, with an audit row (T-2509a)',
    async (status) => {
      const { prisma, tx } = done({
        current: interviewRow({ status: 'COMPLETED' }),
        noShowRequest: 'Round 2: Selected. Good fit',
      });
      await service(prisma).update(
        caller('RECRUITER'),
        INTERVIEW,
        updateDto({ status, note: 'Wrong row' }),
      );
      expect(tx.stageChangeRequest.updateMany).toHaveBeenCalledWith({
        where: { id: 'REQ-1', status: 'PENDING' },
        data: { status: 'CANCELLED' },
      });
      expect(tx.stageRequestStatusChange.create).toHaveBeenCalledWith({
        data: {
          requestId: 'REQ-1',
          fromStatus: 'PENDING',
          toStatus: 'CANCELLED',
          changedById: STAFF,
          note: 'Round 2 is no longer Completed. Wrong row',
        },
      });
      expect(changeStage).not.toHaveBeenCalled();
    },
  );

  it('cancels the pending Selected request when the result is changed to Hold (T-2509a)', async () => {
    const { prisma, tx } = done({
      current: {
        ...interviewRow({ status: 'COMPLETED' }),
        result: 'SELECTED',
      } as unknown as ReturnType<typeof interviewRow>,
      pipeline: { stage: 'INTERVIEW_COMPLETED', pending: 1 },
      noShowRequest: 'Round 2: Selected',
    });
    await service(prisma).update(caller('RECRUITER'), INTERVIEW, {
      result: 'HOLD',
      note: 'Budget',
    } as UpdateDto);
    expect(
      tx.stageRequestStatusChange.create.mock.calls[0]?.[0].data,
    ).toMatchObject({
      requestId: 'REQ-1',
      toStatus: 'CANCELLED',
      note: 'The result of round 2 was changed. Budget',
    });
  });

  it('keeps a pending request while the round stays Completed (T-2509a)', async () => {
    const { prisma, tx } = done({ noShowRequest: 'Round 2: Selected' });
    await service(prisma).update(
      caller('RECRUITER'),
      INTERVIEW,
      updateDto({ notes: 'Bring papers' }),
    );
    expect(tx.stageChangeRequest.updateMany).not.toHaveBeenCalled();
  });

  it('goes back to the outcome of the round still completed', async () => {
    const { prisma, tx } = done({ leftRound: { round: 1, result: null } });
    await service(prisma).update(
      caller(),
      INTERVIEW,
      updateDto({ status: 'SCHEDULED' }),
    );
    expect(
      tx.submissionPostInterviewChange.create.mock.calls[0]?.[0].data,
    ).toMatchObject({
      toStatus: 'FIRST_ROUND_DONE',
      note: 'Round 1: 1st round done. Round 2 was changed from Completed to Scheduled.',
    });
  });

  it('keeps an outcome a person set by hand while another round is completed, else clears it (T-2560)', async () => {
    const byHand = {
      outcome: 'HR_SELECT',
      latestOutcome: { toStatus: 'HR_SELECT', note: 'HR liked her' },
    };
    const kept = done({ ...byHand, leftRound: { round: 1, result: null } });
    await service(kept.prisma).update(
      caller(),
      INTERVIEW,
      updateDto({ status: 'SCHEDULED' }),
    );
    expect(kept.tx.submissionPostInterviewChange.create).not.toHaveBeenCalled();
    const cleared = done(byHand);
    await service(cleared.prisma).update(
      caller(),
      INTERVIEW,
      updateDto({ status: 'NO_SHOW' }),
    );
    expect(
      cleared.tx.submissionPostInterviewChange.create.mock.calls[0]?.[0].data,
    ).toMatchObject({ fromStatus: 'HR_SELECT', toStatus: null });
  });

  it('touches no outcome while the round stays Completed, or never was', async () => {
    for (const current of [
      interviewRow({ status: 'COMPLETED' }),
      interviewRow(),
    ]) {
      const { prisma, tx } = done({ current });
      await service(prisma).update(
        caller(),
        INTERVIEW,
        updateDto({ notes: 'Bring papers' }),
      );
      expect(tx.submissionPostInterviewChange.findFirst).not.toHaveBeenCalled();
    }
  });
});

describe('InterviewsService.update: taking back a result that moved the candidate (T-2539, D-22533)', () => {
  beforeEach(() => {
    vi.mocked(assertMoveAllowed).mockReset().mockResolvedValue(undefined);
    vi.mocked(assertOutcomeDecider).mockReset().mockResolvedValue(undefined);
    vi.mocked(changeStage).mockReset().mockResolvedValue(undefined);
    vi.mocked(raiseStageRequest).mockReset().mockResolvedValue('request-1');
  });
  const completed = (result: string) =>
    ({
      ...interviewRow({ status: 'COMPLETED' }),
      result,
    }) as unknown as ReturnType<typeof interviewRow>;
  const rejected = (over: Parameters<typeof mock>[0] = {}) =>
    mock({
      current: completed('REJECTED'),
      lockedStage: 'DROPPED',
      lockedStatus: 'REJECTED',
      pipeline: { stage: 'DROPPED', status: 'REJECTED' },
      resultRow: {
        fromStage: 'INTERVIEW_SCHEDULED',
        fromStatus: 'SECOND_ROUND',
        note: 'Round 2: Rejected. Weak',
      },
      ...over,
    });
  const selected = (over: Parameters<typeof mock>[0] = {}) =>
    mock({
      current: completed('SELECTED'),
      lockedStage: 'SELECTED',
      pipeline: { stage: 'SELECTED' },
      resultRow: {
        fromStage: 'INTERVIEW_SCHEDULED',
        fromStatus: null,
        note: 'Round 2: Selected',
      },
      ...over,
    });
  const back = (
    prisma: object,
    status: 'SCHEDULED' | 'NO_SHOW' | 'CANCELLED',
    role: Role = 'BOSS',
  ) =>
    service(prisma).update(
      caller(role),
      INTERVIEW,
      updateDto({ status, note: 'Wrong row' }),
    );

  it.each([
    [
      'SCHEDULED',
      'INTERVIEW_SCHEDULED',
      null,
      'Round 2: Result Rejected taken back. Wrong row',
    ],
    ['NO_SHOW', 'DROPPED', 'NO_SHOW', 'Round 2: Not attended. Wrong row'],
    [
      'CANCELLED',
      'INTERVIEW_SCHEDULED',
      'SECOND_ROUND',
      'Round 2: Result Rejected taken back. Wrong row',
    ],
  ] as const)(
    'a Rejected round set to %s puts the candidate at %s / %s',
    async (status, to, toStatus, note) => {
      const { prisma, tx } = rejected();
      await back(prisma, status);
      expect(changeStage).toHaveBeenCalledExactlyOnceWith(tx, {
        submissionId: SUBMISSION,
        from: 'DROPPED',
        to,
        status: toStatus,
        note,
        changedById: ME,
      });
    },
  );

  it('a Selected round set to Not attended drops the candidate, from beyond the interview stages', async () => {
    const { prisma, tx } = selected();
    await back(prisma, 'NO_SHOW');
    expect(changeStage).toHaveBeenCalledExactlyOnceWith(
      tx,
      expect.objectContaining({
        from: 'SELECTED',
        to: 'DROPPED',
        status: 'NO_SHOW',
      }),
    );
  });

  it.each(['SCHEDULED', 'NO_SHOW'] as const)(
    'a Recruiter who takes a Selected result back to %s asks for the move',
    async (status) => {
      const { prisma, tx } = selected();
      await back(prisma, status, 'RECRUITER');
      expect(changeStage).not.toHaveBeenCalled();
      expect(raiseStageRequest).toHaveBeenCalledExactlyOnceWith(
        tx,
        expect.objectContaining({
          from: 'SELECTED',
          to: status === 'SCHEDULED' ? 'INTERVIEW_SCHEDULED' : 'DROPPED',
          postInterviewStatus: null,
        }),
      );
    },
  );

  it('back to Joined for someone who had joined is asked for by a Team Lead and made by the client’s Manager (T-2541, D-22541)', async () => {
    // A Team Lead owns the onboarding, so the client's Manager decides this only as a return to Joined.
    const client = jobClient(ME, {
      id: 'onboarder',
      name: 'Deepa Lead',
      role: 'TL',
      reportsToId: ME,
      archivedAt: null,
    });
    const wasJoined = () =>
      rejected({
        pipeline: {
          stage: 'DROPPED',
          status: 'REJECTED',
          joining: { id: 'j1' },
          joinedMoves: 1,
          client,
        },
        resultRow: {
          fromStage: 'JOINED',
          fromStatus: null,
          note: 'Round 2: Rejected. Weak',
        },
      });
    const asked = wasJoined();
    await back(asked.prisma, 'CANCELLED', 'TL');
    expect(changeStage).not.toHaveBeenCalled();
    expect(raiseStageRequest).toHaveBeenCalledExactlyOnceWith(
      asked.tx,
      expect.objectContaining({ from: 'DROPPED', to: 'JOINED' }),
    );
    const made = wasJoined();
    await back(made.prisma, 'CANCELLED', 'MANAGER');
    expect(raiseStageRequest).toHaveBeenCalledTimes(1);
    expect(changeStage).toHaveBeenCalledExactlyOnceWith(
      made.tx,
      expect.objectContaining({ from: 'DROPPED', to: 'JOINED' }),
    );
  });

  it('back from the drop for someone who had joined is asked for by a Team Lead and made by the client’s Manager (T-2547, D-22547)', async () => {
    const wasJoined = () =>
      rejected({
        pipeline: { stage: 'DROPPED', status: 'REJECTED', joinedMoves: 1 },
      });
    const asked = wasJoined();
    await back(asked.prisma, 'SCHEDULED', 'TL');
    expect(changeStage).not.toHaveBeenCalled();
    expect(asked.tx.interview.updateMany.mock.calls[0]?.[0].data.status).toBe(
      'SCHEDULED',
    );
    expect(raiseStageRequest).toHaveBeenCalledExactlyOnceWith(
      asked.tx,
      expect.objectContaining({ from: 'DROPPED', to: 'INTERVIEW_SCHEDULED' }),
    );
    const made = wasJoined();
    await back(made.prisma, 'SCHEDULED', 'BOSS');
    expect(raiseStageRequest).toHaveBeenCalledTimes(1);
    expect(changeStage).toHaveBeenCalledTimes(1);
  });

  it('writes one outcome row: the first round is done, not Selected again, once the candidate is back at the interview (T-2547)', async () => {
    const { prisma, tx } = rejected({
      outcome: 'REJECTED',
      latestOutcome: { toStatus: 'REJECTED', note: 'Round 2: Rejected. Weak' },
      leftRound: { round: 1, result: 'SELECTED' },
    });
    // The outcome read after the write is the one written.
    tx.submission.updateMany.mockImplementation(
      async ({ data }: { data: Record<string, unknown> }) => {
        const read = tx.submission.findUniqueOrThrow.getMockImplementation();
        tx.submission.findUniqueOrThrow.mockImplementation(async (args) =>
          args.select.postInterviewStatus
            ? { postInterviewStatus: data.postInterviewStatus }
            : read?.(args),
        );
        return { count: 1 };
      },
    );
    await back(prisma, 'SCHEDULED');
    expect(tx.submissionPostInterviewChange.create).toHaveBeenCalledTimes(1);
    expect(
      tx.submissionPostInterviewChange.create.mock.calls[0]?.[0].data,
    ).toMatchObject({ fromStatus: 'REJECTED', toStatus: 'FIRST_ROUND_DONE' });
  });

  it('takes back an outcome set by hand since, with the reason typed (T-2547)', async () => {
    const { prisma, tx } = rejected({
      outcome: 'REJECTED',
      latestOutcome: { toStatus: 'REJECTED', note: 'Client called' },
    });
    await back(prisma, 'SCHEDULED');
    expect(
      tx.submissionPostInterviewChange.create.mock.calls[0]?.[0].data,
    ).toMatchObject({
      fromStatus: 'REJECTED',
      toStatus: null,
      note: 'Round 2 was changed from Completed to Scheduled. Wrong row',
    });
  });

  it('leaves a candidate a person moved since where they are; a drop then stands', async () => {
    const byHand = {
      fromStage: 'INTERVIEW_COMPLETED',
      fromStatus: null,
      note: 'He said no',
    };
    const one = selected({ resultRow: byHand });
    await back(one.prisma, 'SCHEDULED');
    expect(changeStage).not.toHaveBeenCalled();
    const joined = selected({ pipeline: { stage: 'JOINED' } });
    await back(joined.prisma, 'NO_SHOW');
    expect(changeStage).not.toHaveBeenCalled();
    const dropped = rejected({ resultRow: byHand });
    await expect(back(dropped.prisma, 'SCHEDULED')).rejects.toThrow(
      new BadRequestException(DROPPED_UPDATE),
    );
  });

  it('is a 409 when the candidate is already on the job again', async () => {
    vi.mocked(changeStage).mockRejectedValueOnce(
      Object.assign(
        new Prisma.PrismaClientKnownRequestError('dup', {
          code: 'P2002',
          clientVersion: '7',
        }),
      ),
    );
    await expect(back(rejected().prisma, 'SCHEDULED')).rejects.toThrow(
      new ConflictException(ALREADY_BACK),
    );
  });

  it('cancels the request to take it back once the round is Completed again', async () => {
    const { prisma, tx } = mock({
      current: interviewRow({ status: 'SCHEDULED' }),
      pipeline: { stage: 'SELECTED' },
      noShowRequest: 'Round 2: Result Selected taken back. Wrong row',
    });
    await service(prisma).update(caller('BOSS'), INTERVIEW, {
      result: 'SELECTED',
    } as UpdateDto);
    expect(
      tx.stageRequestStatusChange.create.mock.calls[0]?.[0].data,
    ).toMatchObject({
      toStatus: 'CANCELLED',
      note: 'Round 2 is Completed again.',
    });
  });
});

describe("InterviewsService: a result's reason and the client form (T-2509)", () => {
  it("leaves a Recruiter's reason to the request while its outcome waits for approval", async () => {
    vi.mocked(raiseStageRequest).mockReset().mockResolvedValue('request-1');
    const { prisma, tx } = mock({
      pipeline: { stage: 'INTERVIEW_SCHEDULED' },
      current: interviewRow({ round: 1 }),
    });
    await service(prisma).update(caller('RECRUITER'), INTERVIEW, {
      result: 'REJECTED',
      note: 'Weak English',
    } as UpdateDto);
    expect(
      tx.submissionPostInterviewChange.create.mock.calls[0]?.[0].data.note,
    ).toBe('Round 1: 1st round done.');
    expect(vi.mocked(raiseStageRequest).mock.calls[0]?.[1].note).toBe(
      'Round 1: Rejected. Weak English',
    );
  });

  it.each([true, false])(
    'says %s when the submission is one whose form the caller may fill, read under the write scope',
    async (fillable) => {
      const { prisma } = mock();
      prisma.submission.findMany.mockResolvedValue(
        fillable ? [{ id: SUBMISSION }] : [],
      );
      const out = await service(prisma).findOne(caller('TL'), INTERVIEW);
      expect(out.canFillClientForm).toBe(fillable);
      expect(prisma.submission.findMany).toHaveBeenCalledWith({
        where: {
          AND: [
            { id: { in: [SUBMISSION] } },
            submissionWriteScope(caller('TL')),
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
    },
  );
});

describe('InterviewsService.update: later rounds and a new reason (T-2560, D-22560)', () => {
  beforeEach(() => {
    vi.mocked(assertMoveAllowed).mockReset().mockResolvedValue(undefined);
    vi.mocked(assertOutcomeDecider).mockReset().mockResolvedValue(undefined);
    vi.mocked(changeStage).mockReset().mockResolvedValue(undefined);
    vi.mocked(raiseStageRequest).mockClear();
    vi.mocked(notifyInterviewResult).mockClear();
  });
  const LATER = {
    id: 'round-3',
    scheduledAt: new Date('2099-01-05T05:00:00.000Z'),
    timeSet: false,
  };

  it('a Selected result cancels the later round already booked, with its log row', async () => {
    const { prisma, tx } = mock({
      pipeline: { stage: 'INTERVIEW_SCHEDULED' },
      coming: [LATER],
    });
    await service(prisma).update(caller(), INTERVIEW, {
      result: 'SELECTED',
      note: 'Good fit',
    } as UpdateDto);
    expect(tx.interview.updateMany).toHaveBeenLastCalledWith({
      where: {
        id: 'round-3',
        status: 'SCHEDULED',
        scheduledAt: LATER.scheduledAt,
      },
      data: { status: 'CANCELLED' },
    });
    expect(tx.interviewChange.create.mock.calls.at(-1)?.[0].data).toMatchObject(
      {
        interviewId: 'round-3',
        toStatus: 'CANCELLED',
        note: `${CANCELLED_BY_SELECTION} Good fit`,
      },
    );
  });

  it.each([
    ['HOLD', caller()],
    // A Recruiter's Selected waits for approval, which cancels it.
    ['SELECTED', caller('RECRUITER')],
  ] as const)('a %s result leaves it', async (result, who) => {
    const { prisma, tx } = mock({
      pipeline: { stage: 'INTERVIEW_SCHEDULED' },
      coming: [LATER],
    });
    await service(prisma).update(who, INTERVIEW, {
      result,
      note: 'Budget',
    } as UpdateDto);
    expect(tx.interview.findMany).not.toHaveBeenCalled();
  });

  const held = (
    over: Parameters<typeof mock>[0] = {},
    lastReason: string | null = 'Budget',
  ) => {
    const m = mock({
      current: {
        ...interviewRow({ status: 'COMPLETED' }),
        result: 'HOLD',
      } as unknown as ReturnType<typeof interviewRow>,
      pipeline: { stage: 'INTERVIEW_COMPLETED', status: 'SELECTED_HOLD' },
      outcome: 'SHORTLISTED',
      latestOutcome: {
        toStatus: 'SHORTLISTED',
        note: 'Round 2: Shortlisted. Budget',
      },
      ...over,
    });
    m.prisma.interviewChange.findMany.mockResolvedValue([
      { interviewId: INTERVIEW, note: lastReason } as never,
    ]);
    return m;
  };
  const again = (prisma: object, over: Partial<UpdateDto> = {}) =>
    service(prisma).update(caller(), INTERVIEW, {
      result: 'HOLD',
      note: ' Client on leave ',
      ...over,
    } as UpdateDto);

  it('the same result with a new reason is logged on the round and on Lineups, and moves and tells nobody', async () => {
    const { prisma, tx } = held();
    await again(prisma);
    expect(tx.interviewChange.create.mock.calls[0]?.[0].data).toMatchObject({
      fromStatus: 'COMPLETED',
      toStatus: 'COMPLETED',
      result: 'HOLD',
      note: ' Client on leave ',
    });
    expect(tx.submissionPostInterviewChange.create).toHaveBeenCalledWith({
      data: {
        submissionId: SUBMISSION,
        fromStatus: 'SHORTLISTED',
        toStatus: 'SHORTLISTED',
        changedById: ME,
        note: 'Round 2: Shortlisted. Client on leave',
      },
    });
    expect(notifyInterviewResult).not.toHaveBeenCalled();
    expect(changeStage).not.toHaveBeenCalled();
    expect(raiseStageRequest).not.toHaveBeenCalled();
  });

  it('leaves another outcome set since alone, and moves nobody who was moved since', async () => {
    const { prisma, tx } = held({
      outcome: 'HR_SELECT',
      pipeline: { stage: 'SCREENING' },
    });
    await again(prisma);
    expect(tx.interviewChange.create).toHaveBeenCalledTimes(1);
    expect(tx.submissionPostInterviewChange.create).not.toHaveBeenCalled();
    expect(changeStage).not.toHaveBeenCalled();
  });

  it('the same result with the same reason writes nothing', async () => {
    const { prisma, tx } = held({}, 'Client on leave');
    await again(prisma);
    expect(tx.interviewChange.create).not.toHaveBeenCalled();
    expect(tx.submissionPostInterviewChange.create).not.toHaveBeenCalled();
  });

  it('a details edit next to the same result keeps its note as a note on the details', async () => {
    const { prisma, tx } = held();
    await again(prisma, { interviewerName: 'Deepa HR' });
    expect(tx.interviewChange.create.mock.calls[0]?.[0].data).toMatchObject({
      changedDetails: ['INTERVIEWER'],
      result: null,
    });
    expect(tx.submissionPostInterviewChange.create).not.toHaveBeenCalled();
  });

  it('mails nobody again for a Selected result with a new reason', async () => {
    const { prisma } = held({
      current: {
        ...interviewRow({ status: 'COMPLETED' }),
        result: 'SELECTED',
      } as unknown as ReturnType<typeof interviewRow>,
      pipeline: { stage: 'SCREENING' },
    });
    const send = vi.fn();
    const interviews = new InterviewsService(
      prisma as unknown as PrismaService,
      {} as AppSettingsService,
      { send } as unknown as SelectedConfirmationService,
    );
    await interviews.update(caller(), INTERVIEW, {
      result: 'SELECTED',
      note: 'Strong English',
    } as UpdateDto);
    expect(send).not.toHaveBeenCalled();
  });
});
