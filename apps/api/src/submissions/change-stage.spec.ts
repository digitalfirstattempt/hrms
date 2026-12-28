import { BadRequestException, ForbiddenException } from '@nestjs/common';
import {
  INTERVIEW_STATUS_TRIGGER,
  NOT_OUTCOME_DECIDER,
  NOT_OUTCOME_DECIDER_MESSAGE,
  NOT_REJOIN_DECIDER_MESSAGE,
  NOT_STAGE_DECIDER,
  STAGE_LABEL,
  STAGES,
  SUBMISSION_STATUS_LABEL,
  type Role,
  type Stage,
} from '@fa/shared';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { indiaDay } from '../common/date-only.js';
import type { Prisma } from '../generated/prisma/client.js';
import {
  lapseIncentives,
  restoreLeftIncentives,
} from '../incentives/incentive-sync.js';
import { snapshotRate } from '../invoices/rate-snapshot.js';
import { onDropAfterJoining } from '../replacement-cases/drop-after-joining.js';
import { applyFilledRule } from '../requirements/filled-rule.js';
import {
  restoreLeftPayout,
  syncVendorPayout,
} from '../vendor-payouts/payout-sync.js';
import {
  assertDroppedOn,
  assertJoiningSet,
  assertOutcomeDecider,
  assertRejectionReason,
  assertRoundBehindMove,
  assertStatusFits,
  changeStage,
} from './change-stage.js';
import { notifyJoined } from './joined-notice.js';
import { moveStage } from './stage-move.js';
import {
  DROP_DATE_IN_FUTURE,
  DROP_DATE_NOT_DROPPED,
  INTERVIEW_DETAILS_NOT_ALLOWED,
  INTERVIEW_TIME_NOT_ALLOWED,
  INTERVIEW_TIME_REQUIRED,
  NO_JOINING_DATE,
  NO_REJECTION_REASON,
  notJoiningConfirmer,
  notStageDecider,
  statusNotInStage,
} from './submission-messages.js';
import { notifyStageMoved } from './activity-notices.js';
import {
  CANCELLED_BY_DROP,
  cancelComingRounds,
} from '../interviews/cancel-coming-rounds.js';

vi.mock('../interviews/cancel-coming-rounds.js', async (importOriginal) => ({
  ...(await importOriginal<
    typeof import('../interviews/cancel-coming-rounds.js')
  >()),
  cancelComingRounds: vi.fn(),
}));
vi.mock('./activity-notices.js', () => ({ notifyStageMoved: vi.fn() }));

vi.mock('./stage-move.js', () => ({ moveStage: vi.fn() }));
vi.mock('../vendor-payouts/payout-sync.js', () => ({
  restoreLeftPayout: vi.fn(),
  syncVendorPayout: vi.fn(),
}));
vi.mock('../incentives/incentive-sync.js', () => ({
  lapseIncentives: vi.fn(),
  restoreLeftIncentives: vi.fn(),
}));
vi.mock('../invoices/rate-snapshot.js', () => ({ snapshotRate: vi.fn() }));
vi.mock('./joined-notice.js', () => ({ notifyJoined: vi.fn() }));
vi.mock('../requirements/filled-rule.js', () => ({
  applyFilledRule: vi.fn(),
}));
vi.mock('../replacement-cases/drop-after-joining.js', () => ({
  onDropAfterJoining: vi.fn().mockResolvedValue(null),
}));

const tx = {
  $queryRaw: vi.fn().mockResolvedValue([]),
  submission: {
    findUniqueOrThrow: vi.fn().mockResolvedValue({ requirementId: 'r1' }),
  },
  submissionStageChange: { findFirst: vi.fn().mockResolvedValue(null) },
} as unknown as Prisma.TransactionClient;

const move = (from: Stage, to: Stage) =>
  changeStage(tx, { submissionId: 's1', from, to, changedById: 'mover' });

beforeEach(() => vi.mocked(onDropAfterJoining).mockClear());

describe('changeStage: drop after joining (T-2365)', () => {
  it('calls the drop hook on Joined to Dropped, in the move transaction, by the mover', async () => {
    await move('JOINED', 'DROPPED');
    expect(onDropAfterJoining).toHaveBeenCalledTimes(1);
    expect(onDropAfterJoining).toHaveBeenCalledWith(tx, {
      submissionId: 's1',
      changedById: 'mover',
      trigger: 'MOVE',
      now: expect.any(Date),
    });
  });

  it.each([
    ['SELECTED', 'DROPPED'],
    ['INTERVIEW_SCHEDULED', 'DROPPED'],
    ['DROPPED', 'JOINED'],
    ['JOINED', 'SELECTED'],
    ['DROPPED', 'DROPPED'],
  ] as const)(
    'does not call it on %s to %s for someone who never joined',
    async (from, to) => {
      await move(from, to);
      expect(onDropAfterJoining).not.toHaveBeenCalled();
    },
  );
});

describe('changeStage: a drop cancels the rounds still to come (T-2560, D-22560)', () => {
  beforeEach(() => vi.mocked(cancelComingRounds).mockClear());

  it.each([
    ['INTERVIEW_SCHEDULED', 'REJECTED'],
    ['SELECTED', 'NOT_INTERESTED'],
    ['JOINED', null],
    ['INTERVIEW_COMPLETED', undefined],
    // Dropped / Not attended given another status: the change within the stage does it too.
    ['DROPPED', 'REJECTED'],
  ] as const)('from %s with status %s', async (from, status) => {
    await changeStage(tx, {
      submissionId: 's1',
      from,
      to: 'DROPPED',
      status,
      changedById: 'mover',
      note: 'Took another job.',
    });
    expect(cancelComingRounds).toHaveBeenCalledExactlyOnceWith(tx, {
      submissionId: 's1',
      changedById: 'mover',
      why: CANCELLED_BY_DROP,
      note: 'Took another job.',
      now: expect.any(Date),
    });
  });

  it.each([
    ['INTERVIEW_SCHEDULED', 'DROPPED', 'NO_SHOW'],
    ['DROPPED', 'DROPPED', 'NO_SHOW'],
    ['INTERVIEW_SCHEDULED', 'SELECTED', null],
    ['DROPPED', 'INTERVIEW_SCHEDULED', null],
  ] as const)('not from %s to %s with status %s', async (from, to, status) => {
    await changeStage(tx, {
      submissionId: 's1',
      from,
      to,
      status,
      changedById: 'mover',
    });
    expect(cancelComingRounds).not.toHaveBeenCalled();
  });
});

describe('changeStage: dropped after a step back from Joined (T-2549)', () => {
  const joinedBefore = tx.submissionStageChange
    .findFirst as unknown as ReturnType<typeof vi.fn>;
  beforeEach(() => {
    for (const fn of [
      lapseIncentives,
      notifyStageMoved,
      restoreLeftIncentives,
      restoreLeftPayout,
      syncVendorPayout,
    ])
      vi.mocked(fn).mockClear();
  });

  it.each(['SELECTED', 'INTERVIEW_COMPLETED', 'INTERESTED'] as const)(
    'puts their own money back, then runs the drop hook on %s to Dropped, and tells people once',
    async (from) => {
      joinedBefore.mockResolvedValueOnce({ id: 'joined-move' });
      await move(from, 'DROPPED');
      expect(joinedBefore).toHaveBeenCalledWith({
        where: { submissionId: 's1', toStage: 'JOINED' },
        select: { id: true },
      });
      expect(restoreLeftPayout).toHaveBeenCalledWith(tx, 's1', 'mover');
      expect(restoreLeftIncentives).toHaveBeenCalledWith(tx, 's1', 'mover');
      expect(onDropAfterJoining).toHaveBeenCalledTimes(1);
      const order = (fn: unknown) =>
        (fn as ReturnType<typeof vi.fn>).mock.invocationCallOrder.at(-1) ?? 0;
      expect(order(tx.$queryRaw)).toBeLessThan(order(restoreLeftPayout));
      expect(order(restoreLeftPayout)).toBeLessThan(
        order(restoreLeftIncentives),
      );
      expect(order(restoreLeftIncentives)).toBeLessThan(
        order(onDropAfterJoining),
      );
      expect(notifyStageMoved).not.toHaveBeenCalled();
    },
  );

  it('puts nothing back for someone who never joined, or on a drop straight from Joined', async () => {
    await move('SELECTED', 'DROPPED');
    await move('JOINED', 'DROPPED');
    expect(restoreLeftPayout).not.toHaveBeenCalled();
    expect(restoreLeftIncentives).not.toHaveBeenCalled();
    expect(notifyStageMoved).toHaveBeenCalledTimes(2);
  });
});

describe('changeStage: the full chain (T-2365, T-887)', () => {
  const calls: string[] = [];
  const chainTx = {
    $queryRaw: vi.fn(async () => {
      calls.push('lockDropCases');
      return [];
    }),
    submission: {
      findUniqueOrThrow: vi.fn(),
    },
    submissionStageChange: { findFirst: vi.fn().mockResolvedValue(null) },
  } as unknown as Prisma.TransactionClient;
  const findUniqueOrThrow = chainTx.submission
    .findUniqueOrThrow as unknown as ReturnType<typeof vi.fn>;

  beforeEach(() => {
    calls.length = 0;
    for (const [name, fn] of [
      ['moveStage', moveStage],
      ['syncVendorPayout', syncVendorPayout],
      ['lapseIncentives', lapseIncentives],
      ['snapshotRate', snapshotRate],
      ['notifyJoined', notifyJoined],
      ['onDropAfterJoining', onDropAfterJoining],
      ['applyFilledRule', applyFilledRule],
    ] as const) {
      vi.mocked(fn as (...a: never[]) => unknown)
        .mockReset()
        .mockImplementation(async () => {
          calls.push(name);
          return null;
        });
    }
    findUniqueOrThrow.mockReset().mockResolvedValue({ requirementId: 'r1' });
  });

  const change = (from: Stage, to: Stage) => ({
    submissionId: 's1',
    from,
    to,
    changedById: 'mover',
  });

  it('stops after the guarded move on a change within the same stage', async () => {
    await changeStage(chainTx, {
      ...change('SCREENING', 'SCREENING'),
      status: 'TELEPHONIC_DONE',
    });
    expect(calls).toEqual(['moveStage']);
    expect(findUniqueOrThrow).not.toHaveBeenCalled();
  });

  it('passes the custom stage to the move and stops there for a change between one stage’s columns (T-2456)', async () => {
    const move = { ...change('SCREENING', 'SCREENING'), customStageId: 'c1' };
    await changeStage(chainTx, move);
    expect(moveStage).toHaveBeenCalledWith(chainTx, move);
    expect(calls).toEqual(['moveStage']);
  });

  it('leaves the custom stage out of a status-only change (an interview result), so the move keeps it', async () => {
    const move = {
      ...change('DROPPED', 'DROPPED'),
      status: 'NOT_INTERESTED' as const,
    };
    await changeStage(chainTx, move);
    expect(vi.mocked(moveStage).mock.calls[0][1]).not.toHaveProperty(
      'customStageId',
    );
    expect(calls).toEqual(['moveStage']);
  });

  it('passes the custom stage through on a move to another stage, with every side effect', async () => {
    const move = {
      ...change('INTERVIEW_SCHEDULED', 'SELECTED'),
      customStageId: 'c2',
    };
    await changeStage(chainTx, move);
    expect(moveStage).toHaveBeenCalledWith(chainTx, move);
    expect(calls).toContain('syncVendorPayout');
  });

  it.each([
    ['DROPPED', 'JOINED'],
    ['SELECTED', 'JOINED'],
    ['JOINED', 'DROPPED'],
  ] as const)(
    'locks the replacement cases after the move and before any payout on %s to %s (T-2546)',
    async (from, to) => {
      findUniqueOrThrow.mockResolvedValue({ requirementId: 'r1' });
      await changeStage(chainTx, change(from, to));
      expect(calls.slice(0, 3)).toEqual([
        'moveStage',
        'lockDropCases',
        'syncVendorPayout',
      ]);
    },
  );

  it('runs the side effects in order for an ordinary stage move, without the drop or filled rule', async () => {
    const move = change('INTERVIEW_SCHEDULED', 'SELECTED');
    await changeStage(chainTx, move);
    expect(calls).toEqual([
      'moveStage',
      'syncVendorPayout',
      'lapseIncentives',
      'snapshotRate',
      'notifyJoined',
    ]);
    expect(moveStage).toHaveBeenCalledWith(chainTx, move);
    expect(syncVendorPayout).toHaveBeenCalledWith(chainTx, {
      submissionId: 's1',
      from: 'INTERVIEW_SCHEDULED',
      to: 'SELECTED',
      userId: 'mover',
    });
    expect(lapseIncentives).toHaveBeenCalledWith(chainTx, {
      submissionId: 's1',
      from: 'INTERVIEW_SCHEDULED',
      to: 'SELECTED',
      userId: 'mover',
    });
    expect(snapshotRate).toHaveBeenCalledWith(chainTx, move);
    expect(notifyJoined).toHaveBeenCalledWith(chainTx, move);
    expect(findUniqueOrThrow).not.toHaveBeenCalled();
  });

  it('tells the Owners and the line of a stage move through the one writer, after the Joined notice (T-2452)', async () => {
    vi.mocked(notifyStageMoved).mockClear();
    const move = change('SCREENING', 'INTERVIEW_SCHEDULED');
    await changeStage(chainTx, move);
    expect(notifyStageMoved).toHaveBeenCalledTimes(1);
    expect(notifyStageMoved).toHaveBeenCalledWith(chainTx, move);
    expect(
      vi.mocked(notifyJoined).mock.invocationCallOrder.at(-1),
    ).toBeLessThan(vi.mocked(notifyStageMoved).mock.invocationCallOrder[0]!);
  });

  it('does not call the stage notice for a change within the same stage (T-2452)', async () => {
    vi.mocked(notifyStageMoved).mockClear();
    await changeStage(chainTx, change('SCREENING', 'SCREENING'));
    expect(notifyStageMoved).not.toHaveBeenCalled();
  });

  it('applies the filled rule as JOINED for a move into Joined, reading the requirement', async () => {
    await changeStage(chainTx, change('SELECTED', 'JOINED'));
    expect(findUniqueOrThrow).toHaveBeenCalledWith({
      where: { id: 's1' },
      select: { requirementId: true },
    });
    expect(applyFilledRule).toHaveBeenCalledWith(
      chainTx,
      'r1',
      'mover',
      'JOINED',
    );
    expect(onDropAfterJoining).not.toHaveBeenCalled();
  });

  it.each(['DROPPED', 'SELECTED'] as const)(
    'applies the filled rule as LEFT_JOINED for a move out of Joined to %s',
    async (to) => {
      await changeStage(chainTx, change('JOINED', to));
      expect(applyFilledRule).toHaveBeenCalledWith(
        chainTx,
        'r1',
        'mover',
        'LEFT_JOINED',
      );
      expect(calls.includes('onDropAfterJoining')).toBe(to === 'DROPPED');
    },
  );

  it('opens the replacement case before the filled rule on Joined to Dropped', async () => {
    await changeStage(chainTx, change('JOINED', 'DROPPED'));
    expect(calls.indexOf('onDropAfterJoining')).toBeLessThan(
      calls.indexOf('applyFilledRule'),
    );
  });

  it('lets a missing submission propagate so the transaction rolls back', async () => {
    const failure = new Error('not found');
    findUniqueOrThrow.mockRejectedValue(failure);
    await expect(
      changeStage(chainTx, change('SELECTED', 'JOINED')),
    ).rejects.toBe(failure);
    expect(applyFilledRule).not.toHaveBeenCalled();
  });
});

describe('assertJoiningSet', () => {
  const find = vi.fn();
  const db = {
    joining: { findUnique: find },
  } as unknown as Prisma.TransactionClient;
  beforeEach(() => find.mockReset());

  it.each(STAGES.filter((s) => s !== 'JOINED'))(
    'reads nothing for a move to %s',
    async (to) => {
      await expect(assertJoiningSet(db, 's1', to)).resolves.toBeUndefined();
      expect(find).not.toHaveBeenCalled();
    },
  );

  it('refuses Joined with no joining row (400)', async () => {
    find.mockResolvedValue(null);
    await expect(assertJoiningSet(db, 's1', 'JOINED')).rejects.toThrow(
      new BadRequestException(NO_JOINING_DATE),
    );
    expect(find).toHaveBeenCalledWith({
      where: { submissionId: 's1' },
      select: { id: true },
    });
  });

  it('passes Joined when the joining row exists', async () => {
    find.mockResolvedValue({ id: 'j1' });
    await expect(assertJoiningSet(db, 's1', 'JOINED')).resolves.toBeUndefined();
  });
});

describe('assertOutcomeDecider', () => {
  const OWNER_ID = 'onboarding-owner';
  const MANAGER_ID = 'client-manager';
  const person = (id: string, role: string) => ({
    id,
    role,
    reportsToId: MANAGER_ID,
    archivedAt: null,
  });
  const client = (named: ReturnType<typeof person> | null = null) => ({
    managerId: MANAGER_ID,
    onboardingOwner: named,
    agency: { onboardingOwner: null },
  });
  const submissionFindUnique = vi.fn();
  const stageRules = vi.fn();
  const db = {
    submission: { findUnique: submissionFindUnique },
    pipelineStageRule: { findMany: stageRules },
  } as unknown as Parameters<typeof assertOutcomeDecider>[0];
  const run = (caller: { id: string; role: Role }, from: Stage, to: Stage) =>
    assertOutcomeDecider(
      db,
      { ...caller, agencyId: 'agency-1' },
      { submissionId: 's1', from, to },
    );
  const joinedRead = (joinedLogs: number, named = person(OWNER_ID, 'TL')) =>
    submissionFindUnique.mockResolvedValue({
      joining: { id: 'j1' },
      requirement: { client: client(named) },
      _count: { stageChanges: joinedLogs },
    });
  /** The candidate of a client run by MANAGER_ID with a TL as onboarding owner, with or without a joining date. */
  const read = (joining: { id: string } | null) =>
    submissionFindUnique.mockResolvedValue({
      joining,
      requirement: { client: client(person(OWNER_ID, 'TL')) },
      _count: { stageChanges: 0 },
    });

  beforeEach(() => {
    submissionFindUnique.mockReset();
    stageRules.mockReset().mockResolvedValue([]);
  });

  it('lets the Owner through any outcome move without a read', async () => {
    for (const to of ['JOINED', 'DROPPED', 'SELECTED'] as const) {
      await run({ id: 'o', role: 'BOSS' }, 'SCREENING', to);
    }
    expect(submissionFindUnique).not.toHaveBeenCalled();
  });

  it('reads nothing for the same stage or a move to a stage that is no outcome', async () => {
    const recruiter = { id: 'x', role: 'RECRUITER' } as const;
    await run(recruiter, 'DROPPED', 'DROPPED');
    for (const to of STAGES) {
      if (to === 'SELECTED' || to === 'JOINED' || to === 'DROPPED') continue;
      await run(recruiter, 'SCREENING', to);
    }
    expect(submissionFindUnique).not.toHaveBeenCalled();
  });

  describe('back from Selected or Joined is the client’s Manager’s (T-2526, D-22523)', () => {
    const back = STAGES.slice(0, STAGES.indexOf('SELECTED'));

    it.each<Stage>(['SELECTED', 'JOINED'])(
      'refuses a Recruiter, a Team Lead who owns onboarding and another Manager from %s, and lets the Manager and the Owner',
      async (from) => {
        for (const to of back) {
          read({ id: 'j1' });
          for (const caller of [
            { id: 'r', role: 'RECRUITER' },
            { id: OWNER_ID, role: 'TL' },
            { id: 'm2', role: 'MANAGER' },
          ] as const) {
            await expect(run(caller, from, to)).rejects.toThrow(
              notStageDecider(STAGE_LABEL[to], true),
            );
          }
          await run({ id: MANAGER_ID, role: 'MANAGER' }, from, to);
          await run({ id: 'o', role: 'BOSS' }, from, to);
        }
      },
    );
  });

  describe('back from Dropped is the client’s Manager’s after joining (T-2547, D-22547)', () => {
    const back = STAGES.slice(0, STAGES.indexOf('SELECTED'));
    const others = [
      { id: 'r', role: 'RECRUITER' },
      { id: 'tl', role: 'TL' },
      { id: OWNER_ID, role: 'TL' },
      { id: 'm2', role: 'MANAGER' },
    ] as const;

    it('refuses everyone but the client’s Manager and the Owner', async () => {
      joinedRead(1);
      for (const to of back) {
        for (const caller of others) {
          const refusal: unknown = await run(caller, 'DROPPED', to).catch(
            (e: unknown) => e,
          );
          expect((refusal as ForbiddenException).getResponse()).toEqual(
            notStageDecider(STAGE_LABEL[to], true).getResponse(),
          );
        }
        await run({ id: MANAGER_ID, role: 'MANAGER' }, 'DROPPED', to);
        await run({ id: 'o', role: 'BOSS' }, 'DROPPED', to);
      }
    });

    it('lets anyone move a candidate who never joined, a joining date or not', async () => {
      for (const joining of [null, { id: 'j1' }]) {
        read(joining);
        for (const to of back) {
          for (const caller of others) await run(caller, 'DROPPED', to);
        }
      }
    });
  });

  describe('Selected and Dropped are the client’s Manager’s (T-2516, D-22516)', () => {
    const moves: [Stage, Stage, { id: string } | null][] = [
      ['INTERVIEW_COMPLETED', 'SELECTED', null],
      ['INTERVIEW_COMPLETED', 'SELECTED', { id: 'j1' }],
      ['JOINED', 'SELECTED', { id: 'j1' }],
      ['DROPPED', 'SELECTED', null],
      ['SCREENING', 'DROPPED', null],
      ['JOINED', 'DROPPED', { id: 'j1' }],
    ];

    it.each<[string, string, Role]>([
      ['a Recruiter', 'rec', 'RECRUITER'],
      ['a Team Lead', 'tl', 'TL'],
      ['the Team Lead who owns the onboarding', OWNER_ID, 'TL'],
      ['a Manager of another client', 'm2', 'MANAGER'],
    ])('refuses %s with the code NOT_STAGE_DECIDER', async (_, id, role) => {
      for (const [from, to, joining] of moves) {
        read(joining);
        const refusal = await run({ id, role }, from, to).catch(
          (e: unknown) => e,
        );
        expect(refusal, `${from} to ${to}`).toBeInstanceOf(ForbiddenException);
        expect((refusal as ForbiddenException).getStatus()).toBe(403);
        expect((refusal as ForbiddenException).getResponse()).toEqual(
          notStageDecider(STAGE_LABEL[to]).getResponse(),
        );
        expect((refusal as ForbiddenException).getResponse()).toMatchObject({
          code: NOT_STAGE_DECIDER,
        });
      }
    });

    it('lets the client’s Manager make each of them', async () => {
      for (const [from, to, joining] of moves) {
        read(joining);
        await expect(
          run({ id: MANAGER_ID, role: 'MANAGER' }, from, to),
        ).resolves.toBeUndefined();
      }
      expect(stageRules).not.toHaveBeenCalled();
    });

    it('names the stage as the agency renamed it', async () => {
      read(null);
      stageRules.mockResolvedValue([
        { stage: 'DROPPED', label: 'Closed', allowedFrom: [] },
      ]);
      await expect(
        run({ id: 'tl', role: 'TL' }, 'SCREENING', 'DROPPED'),
      ).rejects.toThrow(notStageDecider('Closed'));
    });

    it('refuses when the submission is gone, like a stranger', async () => {
      submissionFindUnique.mockResolvedValue(null);
      await expect(
        run({ id: MANAGER_ID, role: 'MANAGER' }, 'SCREENING', 'DROPPED'),
      ).rejects.toThrow(notStageDecider('Dropped'));
    });
  });

  it('refuses a stranger confirming Joined with the NOT_JOINING_CONFIRMER code', async () => {
    joinedRead(0);
    const refusal = await run(
      { id: MANAGER_ID, role: 'MANAGER' },
      'SELECTED',
      'JOINED',
    ).catch((e: unknown) => e);
    expect(refusal).toBeInstanceOf(ForbiddenException);
    expect((refusal as ForbiddenException).getResponse()).toEqual(
      (notJoiningConfirmer() as ForbiddenException).getResponse(),
    );
    expect(submissionFindUnique).toHaveBeenCalledTimes(1);
  });

  it('lets the named onboarding owner confirm Joined', async () => {
    joinedRead(0);
    await expect(
      run({ id: OWNER_ID, role: 'TL' }, 'SELECTED', 'JOINED'),
    ).resolves.toBeUndefined();
  });

  it('refuses Joined when the submission is gone, like a stranger', async () => {
    submissionFindUnique.mockResolvedValue(null);
    await expect(
      run({ id: OWNER_ID, role: 'TL' }, 'SELECTED', 'JOINED'),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it.each<Role>(['ACCOUNTS', 'TL', 'RECRUITER', 'MANAGER'])(
    'refuses a %s who does not decide the joining moving a dropped joiner back to Joined (403, T-2541)',
    async (role) => {
      joinedRead(1);
      const refusal = await run(
        { id: 'someone', role },
        'DROPPED',
        'JOINED',
      ).catch((e: unknown) => e);
      expect(refusal).toBeInstanceOf(ForbiddenException);
      expect((refusal as ForbiddenException).getResponse()).toEqual({
        statusCode: 403,
        error: 'Forbidden',
        code: NOT_OUTCOME_DECIDER,
        message: NOT_REJOIN_DECIDER_MESSAGE,
      });
    },
  );

  it.each<[string, string, Role]>([
    ['the client’s Manager', MANAGER_ID, 'MANAGER'],
    ['the onboarding owner', OWNER_ID, 'TL'],
    ['the Owner', 'boss', 'BOSS'],
  ])(
    'lets %s move a dropped joiner back to Joined (T-2541)',
    async (_label, id, role) => {
      joinedRead(1);
      await expect(
        run({ id, role }, 'DROPPED', 'JOINED'),
      ).resolves.toBeUndefined();
    },
  );

  it('keeps the first Joined and Not joined back to Joined from the client’s Manager who does not own onboarding (D-22363)', async () => {
    for (const [from, logs] of [
      ['SELECTED', 0],
      ['SELECTED', 1],
      ['DROPPED', 0],
    ] as const) {
      joinedRead(logs);
      await expect(
        run({ id: MANAGER_ID, role: 'MANAGER' }, from, 'JOINED'),
      ).rejects.toThrow(notJoiningConfirmer());
    }
  });

  it('refuses Dropped to Joined with no earlier Joined log unless the caller is the confirmer', async () => {
    joinedRead(0);
    await expect(
      run({ id: 'tl', role: 'TL' }, 'DROPPED', 'JOINED'),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      run({ id: OWNER_ID, role: 'TL' }, 'DROPPED', 'JOINED'),
    ).resolves.toBeUndefined();
  });

  it.each<[string, Role]>([
    ['tl', 'TL'],
    ['rec', 'RECRUITER'],
    ['m2', 'MANAGER'],
  ])(
    'refuses Not joined to %s (%s) who does not decide the joining (403, NOT_OUTCOME_DECIDER)',
    async (id, role) => {
      read({ id: 'j1' });
      const refusal = await run(
        { id, role },
        'INTERVIEW_SCHEDULED',
        'DROPPED',
      ).catch((e: unknown) => e);
      expect(refusal).toBeInstanceOf(ForbiddenException);
      expect((refusal as ForbiddenException).getStatus()).toBe(403);
      expect((refusal as ForbiddenException).getResponse()).toEqual({
        statusCode: 403,
        error: 'Forbidden',
        code: NOT_OUTCOME_DECIDER,
        message: NOT_OUTCOME_DECIDER_MESSAGE,
      });
    },
  );

  it.each<[string, string, Role]>([
    ['the client’s Manager', MANAGER_ID, 'MANAGER'],
    ['the onboarding owner', OWNER_ID, 'TL'],
  ])('lets %s confirm Not joined', async (_label, id, role) => {
    read({ id: 'j1' });
    await expect(
      run({ id, role }, 'INTERVIEW_SCHEDULED', 'DROPPED'),
    ).resolves.toBeUndefined();
  });
});

describe('assertStatusFits', () => {
  const rulesDb = (rules: object[] = []) => ({
    pipelineStageRule: { findMany: vi.fn().mockResolvedValue(rules) },
  });
  type Move =
    Parameters<typeof assertStatusFits> extends [
      unknown,
      unknown,
      ...infer Rest,
    ]
      ? Rest
      : never;
  const fits = (...move: Move) =>
    assertStatusFits(rulesDb() as never, 'agency-1', ...move);

  it('names the stage as the agency renamed it, and reads names only to refuse (T-2508)', async () => {
    const db = rulesDb([
      { stage: 'SELECTED', label: 'Offer stage', allowedFrom: [] },
    ]);
    await assertStatusFits(db as never, 'agency-1', 'SELECTED', null);
    expect(db.pipelineStageRule.findMany).not.toHaveBeenCalled();
    await expect(
      assertStatusFits(db as never, 'agency-1', 'SELECTED', 'REJECTED'),
    ).rejects.toThrow(
      statusNotInStage(SUBMISSION_STATUS_LABEL.REJECTED, 'Offer stage'),
    );
  });

  it('passes a move with no status and no interview details', async () => {
    await expect(fits('SELECTED', null)).resolves.toBeUndefined();
    await expect(fits('SELECTED', undefined)).resolves.toBeUndefined();
  });

  it('refuses a status of another stage (400) naming both labels', async () => {
    await expect(fits('INTERVIEW_COMPLETED', 'REJECTED')).rejects.toThrow(
      new BadRequestException(
        statusNotInStage(
          SUBMISSION_STATUS_LABEL.REJECTED,
          STAGE_LABEL.INTERVIEW_COMPLETED,
        ),
      ),
    );
  });

  it('accepts a status of its own stage', async () => {
    await expect(fits('DROPPED', 'NO_SHOW')).resolves.toBeUndefined();
  });

  it('needs the interview time exactly with the trigger status', async () => {
    await expect(
      fits('INTERVIEW_SCHEDULED', INTERVIEW_STATUS_TRIGGER),
    ).rejects.toThrow(new BadRequestException(INTERVIEW_TIME_REQUIRED));
    await expect(
      fits('INTERVIEW_SCHEDULED', INTERVIEW_STATUS_TRIGGER, '2026-12-10T10:00'),
    ).resolves.toBeUndefined();
  });

  it('takes the interview place, mode and interviewer with the trigger status too', async () => {
    await expect(
      fits(
        'INTERVIEW_SCHEDULED',
        INTERVIEW_STATUS_TRIGGER,
        '2026-12-10T10:00',
        true,
      ),
    ).resolves.toBeUndefined();
  });

  it('refuses an interview time with any other status or none (400)', async () => {
    await expect(
      fits('INTERVIEW_SCHEDULED', 'FIRST_ROUND', '2026-12-10T10:00'),
    ).rejects.toThrow(new BadRequestException(INTERVIEW_TIME_NOT_ALLOWED));
    await expect(fits('SELECTED', null, '2026-12-10T10:00')).rejects.toThrow(
      new BadRequestException(INTERVIEW_TIME_NOT_ALLOWED),
    );
  });

  it('refuses interview details without the trigger status (400)', async () => {
    await expect(
      fits('INTERVIEW_SCHEDULED', 'FIRST_ROUND', undefined, true),
    ).rejects.toThrow(new BadRequestException(INTERVIEW_DETAILS_NOT_ALLOWED));
    await expect(fits('SELECTED', null, undefined, true)).rejects.toThrow(
      new BadRequestException(INTERVIEW_DETAILS_NOT_ALLOWED),
    );
  });
});

describe('assertDroppedOn', () => {
  const NOW = new Date('2026-12-06T10:00:00Z');

  it('treats no date as no date, for any stage', () => {
    expect(() =>
      assertDroppedOn('INTERVIEW_SCHEDULED', undefined, NOW),
    ).not.toThrow();
    expect(() => assertDroppedOn('DROPPED', undefined, NOW)).not.toThrow();
  });

  it('refuses a date on a move that is not to Dropped (400)', () => {
    expect(() =>
      assertDroppedOn('INTERVIEW_SCHEDULED', '2026-12-01', NOW),
    ).toThrow(new BadRequestException(DROP_DATE_NOT_DROPPED));
  });

  it('accepts today and past days, refuses tomorrow', () => {
    expect(() => assertDroppedOn('DROPPED', '2026-12-06', NOW)).not.toThrow();
    expect(() => assertDroppedOn('DROPPED', '2026-01-01', NOW)).not.toThrow();
    expect(() => assertDroppedOn('DROPPED', '2026-12-07', NOW)).toThrow(
      new BadRequestException(DROP_DATE_IN_FUTURE),
    );
  });

  it('counts the India day, not the UTC day', () => {
    // 20:00 UTC on 5 Dec is already 6 Dec 01:30 in India.
    const evening = new Date('2026-12-05T20:00:00Z');
    expect(indiaDay(evening)).toBe('2026-12-06');
    expect(() =>
      assertDroppedOn('DROPPED', '2026-12-06', evening),
    ).not.toThrow();
    expect(() => assertDroppedOn('DROPPED', '2026-12-07', evening)).toThrow(
      new BadRequestException(DROP_DATE_IN_FUTURE),
    );
  });
});

describe('assertRejectionReason', () => {
  const find = vi.fn();
  const db = {
    rejectionReason: { findFirst: find },
  } as unknown as Prisma.TransactionClient;
  const AGENCY = '00000000-0000-4000-8000-000000000001';
  beforeEach(() => find.mockReset());

  it.each([null, undefined, ''])(
    'is a no-op without a reason (%s)',
    async (id) => {
      await expect(
        assertRejectionReason(db, AGENCY, 'DROPPED', id),
      ).resolves.toBeUndefined();
      await expect(
        assertRejectionReason(db, AGENCY, 'SELECTED', id),
      ).resolves.toBeUndefined();
      expect(find).not.toHaveBeenCalled();
    },
  );

  it('refuses a reason on a move that is not to Dropped without a query (400)', async () => {
    await expect(
      assertRejectionReason(db, AGENCY, 'INTERVIEW_SCHEDULED', 'R1'),
    ).rejects.toThrow(new BadRequestException(NO_REJECTION_REASON));
    expect(find).not.toHaveBeenCalled();
  });

  it('accepts only an active reason of the agency', async () => {
    find.mockResolvedValue(null);
    await expect(
      assertRejectionReason(db, AGENCY, 'DROPPED', 'R1'),
    ).rejects.toThrow(new BadRequestException(NO_REJECTION_REASON));
    expect(find).toHaveBeenCalledWith({
      where: { id: 'R1', agencyId: AGENCY, archivedAt: null },
      select: { id: true },
    });
    find.mockResolvedValue({ id: 'R1' });
    await expect(
      assertRejectionReason(db, AGENCY, 'DROPPED', 'R1'),
    ).resolves.toBeUndefined();
  });
});

describe('assertRoundBehindMove (T-2509, D-22509)', () => {
  const move = (over: Partial<Parameters<typeof assertRoundBehindMove>[0]>) =>
    assertRoundBehindMove({
      from: 'SCREENING',
      to: 'INTERVIEW_SCHEDULED',
      books: false,
      hasInterviewRound: false,
      ...over,
    });

  it('refuses with 400, the code and what to do', () => {
    let error: unknown;
    try {
      move({});
    } catch (e) {
      error = e;
    }
    expect(error).toBeInstanceOf(BadRequestException);
    expect((error as BadRequestException).getResponse()).toEqual({
      statusCode: 400,
      error: 'Bad Request',
      code: 'INTERVIEW_ROUND_REQUIRED',
      message:
        'This candidate has no interview booked. Choose Proceed for interview and give the interview date.',
    });
  });

  it('passes a move that books, a round that stands, the same stage and another stage', () => {
    expect(() => move({ books: true })).not.toThrow();
    expect(() => move({ hasInterviewRound: true })).not.toThrow();
    expect(() => move({ from: 'INTERVIEW_SCHEDULED' })).not.toThrow();
    expect(() => move({ to: 'INTERVIEW_COMPLETED' })).not.toThrow();
  });
});
