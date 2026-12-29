import type {
  InterviewResult,
  InterviewStatus,
  PostInterviewStatus,
  Role,
  Stage,
  SubmissionStatus,
} from '@fa/shared';
import type { AppSettingsService } from '../app-settings/app-settings.service.js';
import {
  InterviewsService,
  interviewPhaseWhere,
  preAttendanceWhere,
} from '../interviews/interviews.service.js';
import type { UpdateInterviewDto } from '../interviews/dto/update-interview.dto.js';
import type { SelectedConfirmationService } from '../mail/selected-confirmation.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { StageRequestsService } from '../stage-requests/stage-requests.service.js';
import { changeStage } from './change-stage.js';
import { closeInterviewOnMove } from './interview-completed-move.js';
import { matches } from './lineup-states-spec.js';
import { LINEUP_ROW } from './lineups.js';
import {
  roundOutcomeNote,
  setPostInterviewStatus,
} from './post-interview-status.js';

/**
 * Which tab a candidate is on after each path of T-2560 (D-22560, Book1 INTERVIEWS and LINEUPS): the real writers run on a
 * small store in memory, then the two tabs' own filters read what they left. Money, notices and the pipeline rules have
 * their own specs and are switched off here.
 */
vi.mock('../vendor-payouts/payout-sync.js', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  restoreLeftPayout: vi.fn(),
  syncVendorPayout: vi.fn(),
}));
vi.mock('../incentives/incentive-sync.js', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  lapseIncentives: vi.fn(),
  restoreLeftIncentives: vi.fn(),
}));
vi.mock('../invoices/rate-snapshot.js', () => ({ snapshotRate: vi.fn() }));
vi.mock('./joined-notice.js', () => ({ notifyJoined: vi.fn() }));
vi.mock('../requirements/filled-rule.js', () => ({ applyFilledRule: vi.fn() }));
vi.mock('../replacement-cases/drop-after-joining.js', () => ({
  onDropAfterJoining: vi.fn(),
}));
vi.mock('../common/seat-chain.js', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  lockDropCases: vi.fn(),
}));
vi.mock('./activity-notices.js', () => ({
  notifyStageMoved: vi.fn(),
  notifyInterviewResult: vi.fn(),
  notifyInterviewScheduled: vi.fn(),
}));
vi.mock('../common/create-notifications.js', () => ({
  createNotifications: vi.fn(),
}));
vi.mock('../interviews/client-form-check.js', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  takeClientFormForMove: vi.fn(),
}));
vi.mock('../pipeline-config/pipeline-rules.js', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  assertMoveAllowed: vi.fn(),
  loadStageNames: vi.fn().mockResolvedValue((stage: string) => stage),
}));

const NOW = new Date('2026-12-29T06:00:00.000Z');
const DUE = new Date('2026-12-28T06:00:00.000Z');
const COMING = new Date('2026-12-30T06:00:00.000Z');
const AGENCY = '00000000-0000-4000-8000-000000000001';
const ROLES = ['BOSS', 'MANAGER', 'TL', 'RECRUITER'] as const;
const caller = (role: Role) => ({
  id: role,
  role,
  agencyId: AGENCY,
  name: 'Deepa',
  reportsToId: null,
});

type Row = Record<string, unknown>;
type Where = Record<string, unknown>;

/** One table of the store: the Prisma calls the writers make, over rows kept in memory. */
function table(rows: Row[], onCreate: (row: Row) => void = () => {}) {
  let seq = rows.length;
  const read = (row: Row | undefined) => (row ? { ...row } : null);
  const found = (args: { where: Where; orderBy?: Record<string, string>[] }) =>
    rows
      .filter((row) => matches(args.where, row))
      .sort((a, b) => {
        for (const key of args.orderBy ?? []) {
          const [[field, dir]] = Object.entries(key);
          const by = Number(a[field]) - Number(b[field]);
          if (by) return dir === 'desc' ? -by : by;
        }
        return 0;
      });
  const api = {
    findMany: async (args: never) => found(args).map(read),
    findFirst: async (args: never) => read(found(args)[0]),
    findUnique: async (args: never) => read(found(args)[0]),
    findUniqueOrThrow: async (args: never) => {
      const row = read(found(args)[0]);
      if (!row) throw new Error('not found');
      return row;
    },
    updateMany: async ({ where, data }: { where: Where; data: Row }) => {
      const hit = rows.filter((row) => matches(where, row));
      for (const row of hit) {
        for (const [key, value] of Object.entries(data)) {
          if (value !== undefined) row[key] = value;
        }
      }
      return { count: hit.length };
    },
    create: async ({ data }: { data: Row }) => {
      seq += 1;
      const row = { id: seq, createdAt: seq, noteEdits: [], ...data };
      onCreate(row);
      rows.push(row);
      return row;
    },
  };
  return api;
}

type Round = {
  status: InterviewStatus;
  at: Date;
  result?: InterviewResult;
};
type State = {
  stage: Stage;
  status?: SubmissionStatus;
  outcome?: PostInterviewStatus;
  outcomeNote?: string;
  rounds: Round[];
};

/** A submission with its rounds and logs, and the tabs that show it. */
function world(state: State) {
  const interviews: Row[] = [];
  const stageChanges: Row[] = [];
  const outcomes: Row[] = [];
  const requests: Row[] = [];
  const changes: Row[] = [];
  const client = {
    id: 'client',
    name: 'Deepa Foods',
    managerId: 'MANAGER',
    manager: { id: 'MANAGER', name: 'Deepa Manager', archivedAt: null },
    onboardingOwner: null,
    agency: { onboardingOwner: null },
  };
  const submission: Row = {
    id: 'sub',
    stage: state.stage,
    status: state.status ?? null,
    postInterviewStatus: state.outcome ?? null,
    customStageId: null,
    rejectionReasonId: null,
    joining: null,
    candidate: { id: 'cand', name: 'Deepa' },
    requirement: { id: 'job', code: 1, title: 'Cook', client },
    interviews,
    stageChanges,
    _count: { stageChanges: 0 },
    get stageRequests() {
      return requests.filter((r) => r.status === 'PENDING');
    },
  };
  state.rounds.forEach((round, i) =>
    interviews.push({
      id: `r${i + 1}`,
      submissionId: 'sub',
      submission,
      round: i + 1,
      status: round.status,
      result: round.result ?? null,
      scheduledAt: round.at,
      timeSet: true,
      originalScheduledAt: round.at,
      rescheduleCount: 0,
      location: null,
      mode: null,
      interviewerName: null,
      notes: null,
      changes: [],
      createdAt: DUE,
    }),
  );
  if (state.outcome) {
    outcomes.push({
      id: 1,
      createdAt: 1,
      submissionId: 'sub',
      toStatus: state.outcome,
      note: state.outcomeNote ?? null,
    });
  }
  const tx = {
    $queryRaw: async () => [],
    submission: {
      ...table([submission]),
      // The rounds it selects by their own filter, as the approval's standing round is.
      findUniqueOrThrow: async (args: {
        select?: { interviews?: { where: Where } };
      }) => {
        const where = args.select?.interviews?.where ?? {};
        return {
          ...submission,
          interviews: interviews.filter((r) => matches(where, r)),
        };
      },
    },
    interview: table(interviews),
    interviewChange: { ...table(changes), fields: {} },
    submissionStageChange: table(stageChanges),
    submissionPostInterviewChange: table(outcomes),
    stageChangeRequest: table(requests, (row) => {
      row.id = `request-${requests.length + 1}`;
      row.status = 'PENDING';
      row.createdAt = NOW;
      row.submission = submission;
      row.requestedBy = { id: row.requestedById, name: 'Deepa' };
      const { create } = row.statusChanges as { create: Row };
      row.statusChanges = [{ createdAt: NOW, ...create }];
    }),
    stageRequestStatusChange: table([]),
    joining: {
      findUnique: async () => submission.joining,
      updateMany: async () => ({ count: 0 }),
    },
    user: { findMany: async () => [], findUnique: async () => null },
  };
  // The forms and notes a response reads back are not what is tested here.
  const prisma = {
    ...tx,
    submission: { ...tx.submission, findMany: async () => [] },
    interview: {
      ...tx.interview,
      findFirst: async ({ where }: { where: { AND: [{ id: string }] } }) => {
        const row = interviews.find((r) => r.id === where.AND[0].id);
        return row ? { ...row, submission: { ...submission } } : null;
      },
    },
    interviewChange: { findMany: async () => [], fields: {} },
    submissionPostInterviewChange: { findMany: async () => [] },
    stageChangeRequest: {
      ...tx.stageChangeRequest,
      findFirst: async ({ where }: { where: { AND: [{ id: string }] } }) => {
        const row = requests.find((r) => r.id === where.AND[0].id);
        return row ? { ...row, submission: { ...submission } } : null;
      },
    },
    $transaction: async (run: (client: typeof tx) => Promise<unknown>) =>
      run(tx),
  } as unknown as PrismaService;
  const interviewsApi = new InterviewsService(
    prisma,
    {} as AppSettingsService,
    { send: vi.fn() } as unknown as SelectedConfirmationService,
  );
  const requestsApi = new StageRequestsService(prisma);

  /** The client's Manager approves what is waiting, if anything. */
  const approve = async () => {
    const waiting = requests.find((r) => r.status === 'PENDING');
    if (waiting) {
      await requestsApi.decide(
        caller('MANAGER'),
        waiting.id as string,
        'APPROVED',
        null,
      );
    }
  };
  return {
    submission,
    interviews,
    changes,
    outcomes,
    approve,
    /** A card moved by hand: the pair `SubmissionsService.move` calls, or a request the Manager approves. */
    async move(role: Role, to: Stage, status: SubmissionStatus | null = null) {
      const from = submission.stage as Stage;
      const asks =
        ['SELECTED', 'JOINED', 'DROPPED'].includes(to) &&
        (role === 'TL' || role === 'RECRUITER');
      if (asks) {
        await tx.stageChangeRequest.create({
          data: {
            submissionId: 'sub',
            requestedById: role,
            fromStage: from,
            toStage: to,
            toStatus: status,
            postInterviewStatus: null,
            droppedOn: null,
            statusChanges: { create: { fromStatus: null, note: 'Asked.' } },
          },
        });
        if (to === 'JOINED') submission.joining = { id: 'joining' };
        return approve();
      }
      const move = {
        submissionId: 'sub',
        from,
        to,
        status,
        changedById: role,
        note: 'By hand.',
      };
      await changeStage(tx as never, move);
      if (from !== to) {
        await closeInterviewOnMove(tx as never, { ...move, now: new Date() });
      }
    },
    update: (role: Role, round: number, dto: Partial<UpdateInterviewDto>) =>
      interviewsApi.update(caller(role), `r${round}`, {
        note: 'Typed.',
        ...dto,
      } as UpdateInterviewDto),
    setOutcome: (to: PostInterviewStatus, note: string) =>
      setPostInterviewStatus(tx as never, {
        submissionId: 'sub',
        to,
        changedById: 'BOSS',
        note,
      }),
    /** The tabs that show the candidate, by the filters of the two pages. */
    tabs() {
      const on: string[] = [];
      if (
        interviews.some((r) =>
          matches(interviewPhaseWhere('PRE_ATTENDANCE'), r),
        )
      ) {
        on.push('Interviews');
      }
      const cancelled = interviews.filter((r) =>
        matches(preAttendanceWhere('CANCELLED'), r),
      );
      expect(cancelled.length).toBeLessThanOrEqual(1);
      if (cancelled.length) on.push('Cancelled');
      if (matches(LINEUP_ROW, submission)) on.push('Lineups');
      return on.join(' + ') || 'none';
    },
    statuses: () => interviews.map((r) => r.status),
  };
}

const scheduled = (at: Date): Round => ({ status: 'SCHEDULED', at });
const attended = (result?: InterviewResult): Round => ({
  status: 'COMPLETED',
  at: DUE,
  result,
});
const missed: Round = { status: 'NO_SHOW', at: DUE };
const cancelledRound: Round = { status: 'CANCELLED', at: DUE };

type World = ReturnType<typeof world>;
type Path = [
  name: string,
  before: State,
  act: (w: World, role: Role) => Promise<unknown>,
  tab: string,
  statuses: InterviewStatus[],
];

const booked: State = {
  stage: 'INTERVIEW_SCHEDULED',
  rounds: [scheduled(COMING)],
};
const secondBooked: State = {
  stage: 'INTERVIEW_SCHEDULED',
  outcome: 'FIRST_ROUND_DONE',
  outcomeNote: 'Round 1: 1st round done.',
  rounds: [attended(), scheduled(COMING)],
};
const noShow: State = {
  stage: 'DROPPED',
  status: 'NO_SHOW',
  rounds: [missed],
};
const byHand: State = {
  stage: 'INTERVIEW_COMPLETED',
  outcome: 'HR_SELECT',
  outcomeNote: 'HR liked her',
  rounds: [attended()],
};

const PATHS: Path[] = [
  // Dropped before the interview.
  ...(['REJECTED', 'NOT_INTERESTED', null] as const).map((status): Path => [
    `dropped before the interview, status ${status}`,
    booked,
    (w, role) => w.move(role, 'DROPPED', status),
    'Lineups',
    ['CANCELLED'],
  ]),
  [
    'dropped after round 1 with round 2 booked',
    secondBooked,
    (w, role) => w.move(role, 'DROPPED', 'REJECTED'),
    'Lineups',
    ['COMPLETED', 'CANCELLED'],
  ],
  [
    'dropped as Not attended once the interview was due',
    { ...booked, rounds: [scheduled(DUE)] },
    (w, role) => w.move(role, 'DROPPED', 'NO_SHOW'),
    'Interviews',
    ['NO_SHOW'],
  ],
  [
    'round 1 Rejected with round 2 booked',
    { ...booked, rounds: [scheduled(DUE), scheduled(COMING)] },
    async (w, role) => {
      await w.update(role, 1, { result: 'REJECTED' });
      await w.approve();
    },
    'Lineups',
    ['COMPLETED', 'CANCELLED'],
  ],
  [
    'round 1 Selected with round 2 booked',
    { ...booked, rounds: [scheduled(DUE), scheduled(COMING)] },
    async (w, role) => {
      await w.update(role, 1, { result: 'SELECTED' });
      await w.approve();
    },
    'Lineups',
    ['COMPLETED', 'CANCELLED'],
  ],
  // A card moved forward.
  ...(['INTERVIEW_COMPLETED', 'SELECTED', 'JOINED'] as const).flatMap(
    (to): Path[] => [
      [
        `Not attended corrected by a move to ${to}`,
        noShow,
        (w, role) => w.move(role, to),
        'Lineups',
        ['COMPLETED'],
      ],
      [
        `moved to ${to} before the interview time`,
        booked,
        (w, role) => w.move(role, to),
        'Lineups',
        ['COMPLETED'],
      ],
      [
        `moved to ${to} with round 1 due and round 2 booked`,
        { ...booked, rounds: [scheduled(DUE), scheduled(COMING)] },
        (w, role) => w.move(role, to),
        // Attended once, and the next round is still to come: two real facts (D-22505).
        to === 'INTERVIEW_COMPLETED' ? 'Interviews + Lineups' : 'Lineups',
        ['COMPLETED', to === 'INTERVIEW_COMPLETED' ? 'SCHEDULED' : 'CANCELLED'],
      ],
      [
        `moved to ${to} with round 1 Completed and round 2 booked`,
        secondBooked,
        (w, role) => w.move(role, to),
        to === 'INTERVIEW_COMPLETED' ? 'Interviews + Lineups' : 'Lineups',
        ['COMPLETED', to === 'INTERVIEW_COMPLETED' ? 'SCHEDULED' : 'CANCELLED'],
      ],
    ],
  ),
  // A Completed round corrected after an outcome was set by hand.
  [
    'the only Completed round set to Not attended',
    byHand,
    async (w, role) => {
      await w.update(role, 1, { status: 'NO_SHOW' });
      await w.approve();
    },
    'Interviews',
    ['NO_SHOW'],
  ],
  [
    'the only Completed round set to Scheduled',
    byHand,
    (w, role) => w.update(role, 1, { status: 'SCHEDULED' }),
    'Interviews',
    ['SCHEDULED'],
  ],
  [
    'the only Completed round set to Cancelled',
    byHand,
    (w, role) => w.update(role, 1, { status: 'CANCELLED' }),
    'Cancelled',
    ['CANCELLED'],
  ],
  [
    'round 2 set to Cancelled with round 1 still Completed',
    { ...byHand, rounds: [attended(), attended()] },
    (w, role) => w.update(role, 2, { status: 'CANCELLED' }),
    'Lineups',
    ['COMPLETED', 'CANCELLED'],
  ],
  [
    'the Completed round of a Selected candidate a person moved there, set to Cancelled',
    { ...byHand, stage: 'SELECTED' },
    (w, role) => w.update(role, 1, { status: 'CANCELLED' }),
    'Lineups',
    ['CANCELLED'],
  ],
  // Cancelled.
  [
    'the only round cancelled',
    booked,
    (w, role) => w.update(role, 1, { status: 'CANCELLED' }),
    'Cancelled',
    ['CANCELLED'],
  ],
  [
    'the second of two rounds cancelled: the latest one is listed once',
    { ...booked, rounds: [cancelledRound, scheduled(COMING)] },
    (w, role) => w.update(role, 2, { status: 'CANCELLED' }),
    'Cancelled',
    ['CANCELLED', 'CANCELLED'],
  ],
  [
    'a round cancelled beside one still booked',
    { ...booked, rounds: [scheduled(DUE), scheduled(COMING)] },
    (w, role) => w.update(role, 1, { status: 'CANCELLED' }),
    'Interviews',
    ['CANCELLED', 'SCHEDULED'],
  ],
  [
    'a cancelled round given a new date',
    { ...booked, rounds: [cancelledRound] },
    (w, role) =>
      w.update(role, 1, {
        scheduledAt: COMING.toISOString(),
        rescheduleSide: 'CLIENT',
      }),
    'Interviews',
    ['SCHEDULED'],
  ],
  // On Lineups only, the Owner's answer to T-2560a (D-22566): the round keeps its status and leaves Interviews.
  [
    'dropped for another reason after the interview time',
    { ...booked, rounds: [scheduled(DUE)] },
    (w, role) => w.move(role, 'DROPPED', 'REJECTED'),
    'Lineups',
    ['SCHEDULED'],
  ],
  [
    'Not attended while the candidate stays at Selected',
    { stage: 'SELECTED', rounds: [scheduled(DUE)] },
    (w, role) => w.update(role, 1, { status: 'NO_SHOW' }),
    'Lineups',
    ['NO_SHOW'],
  ],
  [
    'a round attended after a Not attended one',
    { ...booked, rounds: [missed, scheduled(DUE)] },
    (w, role) => w.update(role, 2, { status: 'COMPLETED' }),
    'Lineups',
    ['NO_SHOW', 'COMPLETED'],
  ],
  [
    'a Not attended candidate dropped again for another reason',
    noShow,
    (w, role) => w.move(role, 'DROPPED', 'REJECTED'),
    'Lineups',
    ['NO_SHOW'],
  ],
  [
    'a round attended after one nobody recorded',
    { ...booked, rounds: [scheduled(DUE), scheduled(DUE)] },
    (w, role) => w.update(role, 2, { status: 'COMPLETED' }),
    'Lineups',
    ['SCHEDULED', 'COMPLETED'],
  ],
  [
    'dropped with no reason after the interview time',
    { ...booked, rounds: [scheduled(DUE)] },
    (w, role) => w.move(role, 'DROPPED'),
    'Lineups',
    ['SCHEDULED'],
  ],
  // Not hidden: the next round, missed or still to come after an attended one, is a fact of its own (D-22505).
  [
    'round 2 missed after round 1 was attended',
    { ...secondBooked, rounds: [attended(), scheduled(DUE)] },
    (w, role) => w.update(role, 2, { status: 'NO_SHOW' }),
    'Interviews + Lineups',
    ['COMPLETED', 'NO_SHOW'],
  ],
];

describe('the tab a candidate is on (T-2560, D-22560)', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(NOW);
  });
  afterEach(() => vi.useRealTimers());

  describe.each(ROLES)('by %s', (role) => {
    it.each(PATHS)('%s', async (_name, before, act, tab, statuses) => {
      const w = world(before);
      await act(w, role);
      expect(w.tabs()).toBe(tab);
      expect(w.statuses()).toEqual(statuses);
      // Every change of a round's status left its log row.
      const changed = before.rounds.filter(
        (round, i) => round.status !== statuses[i],
      ).length;
      expect(w.changes.filter((c) => c.fromStatus !== c.toStatus)).toHaveLength(
        changed,
      );
    });
  });

  describe.each(ROLES)('a wrong Selected result corrected by %s', (role) => {
    describe.each([
      ['from Interview scheduled', false],
      ['from Interview completed', true],
    ])('%s', (_from, completedFirst) => {
      it.each([
        ['NO_SHOW', 'Interviews', null],
        ['NO_SHOW', 'Interviews', 'HR_SELECT'],
        ['SCHEDULED', 'Interviews', null],
        ['SCHEDULED', 'Interviews', 'HR_SELECT'],
        ['CANCELLED', 'Cancelled', null],
        ['CANCELLED', 'Cancelled', 'HR_SELECT'],
      ] as const)(
        'to %s is on %s only, with the outcome changed by hand to %s',
        async (status, tab, byHandOutcome) => {
          const w = world({ ...booked, rounds: [scheduled(DUE)] });
          if (completedFirst) await w.update(role, 1, { status: 'COMPLETED' });
          await w.update(role, 1, { result: 'SELECTED' });
          await w.approve();
          expect(w.submission.stage).toBe('SELECTED');
          expect(w.tabs()).toBe('Lineups');
          if (byHandOutcome) await w.setOutcome(byHandOutcome, 'HR liked her');
          await w.update(role, 1, { status });
          await w.approve();
          expect(w.submission.postInterviewStatus).toBeNull();
          expect(w.outcomes.at(-1)).toMatchObject({
            fromStatus: byHandOutcome ?? 'SELECTED',
            toStatus: null,
          });
          expect(w.statuses()).toEqual([status]);
          expect(w.tabs()).toBe(tab);
        },
      );
    });

    it('keeps the outcome while another round is Completed', async () => {
      const w = world({
        ...booked,
        rounds: [attended(), scheduled(DUE)],
      });
      await w.update(role, 2, { result: 'SELECTED' });
      await w.approve();
      await w.setOutcome('HR_SELECT', 'HR liked her');
      await w.update(role, 2, { status: 'CANCELLED' });
      await w.approve();
      expect(w.submission.postInterviewStatus).toBe('HR_SELECT');
      expect(w.tabs()).toBe('Lineups');
    });
  });

  it('a Selected candidate with no round at all, dropped as Not attended, stays on Lineups: no round shows them elsewhere', async () => {
    const w = world({ stage: 'SCREENING', rounds: [] });
    await w.move('MANAGER', 'SELECTED');
    await w.move('MANAGER', 'DROPPED', 'NO_SHOW');
    expect(w.tabs()).toBe('Lineups');
  });

  it('starts from where the audit found the candidate', () => {
    expect(world(booked).tabs()).toBe('Interviews');
    expect(world(noShow).tabs()).toBe('Interviews');
    expect(world(byHand).tabs()).toBe('Lineups');
    expect(
      world({ ...booked, rounds: [cancelledRound, cancelledRound] }).tabs(),
    ).toBe('Cancelled');
    expect(world({ stage: 'SCREENING', rounds: [] }).tabs()).toBe('none');
  });

  it('a dropped candidate with only a cancelled round is on neither Interviews tab', () => {
    const dropped = { stage: 'DROPPED', rounds: [cancelledRound] } as const;
    expect(
      world({ ...dropped, rounds: [cancelledRound], status: 'NO_SHOW' }).tabs(),
    ).toBe('none');
    expect(world({ ...dropped, rounds: [cancelledRound] }).tabs()).toBe(
      'Lineups',
    );
  });

  it('round 2 Hold after round 1 Hold shows round 2, and round 1 again once round 2 is undone', async () => {
    const w = world({
      stage: 'INTERVIEW_COMPLETED',
      status: 'SELECTED_HOLD',
      outcome: 'SHORTLISTED',
      outcomeNote: roundOutcomeNote(1, 'SHORTLISTED', 'Budget'),
      rounds: [attended('HOLD'), scheduled(DUE)],
    });
    await w.update('RECRUITER', 2, { result: 'HOLD', note: 'On leave' });
    expect(w.outcomes.at(-1)).toMatchObject({
      fromStatus: 'SHORTLISTED',
      toStatus: 'SHORTLISTED',
      note: 'Round 2: Shortlisted. On leave',
    });
    await w.update('RECRUITER', 2, { status: 'CANCELLED', note: 'Wrong row' });
    expect(w.outcomes.at(-1)?.note).toMatch(/^Round 1: Shortlisted\. /);
    expect(w.tabs()).toBe('Lineups');
    // The one attended round left goes too: nothing is left to be on Lineups for.
    await w.update('RECRUITER', 1, { status: 'CANCELLED', note: 'Wrong row' });
    expect(w.submission.postInterviewStatus).toBeNull();
    expect(w.tabs()).toBe('Cancelled');
  });

  it('keeps an outcome set by hand while another round is Completed', async () => {
    const w = world({
      stage: 'INTERVIEW_COMPLETED',
      rounds: [attended(), attended()],
    });
    await w.setOutcome('HR_SELECT', 'HR liked her');
    await w.update('TL', 2, { status: 'SCHEDULED' });
    expect(w.submission.postInterviewStatus).toBe('HR_SELECT');
    await w.update('TL', 1, { status: 'SCHEDULED' });
    expect(w.submission.postInterviewStatus).toBeNull();
    expect(w.tabs()).toBe('Interviews');
  });
});
