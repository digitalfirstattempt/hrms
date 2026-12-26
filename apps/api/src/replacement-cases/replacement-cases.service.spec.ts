import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import type { Role } from '@fa/shared';
import { describe, expect, it, vi } from 'vitest';
import { onboardingJoiningScope } from '../common/data-scope.js';
import { joiningsReach } from '../joinings/joinings-reach.js';
import { JOINED_JOINING } from '../common/joined-joining.js';
import { Prisma } from '../generated/prisma/client.js';
import { LIVE_SUBMISSION } from '../common/live-submission.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import {
  cancelReplacementPayout,
  capEarlierPayouts,
  lockLaterSeat,
  originalPayoutStands,
  reduceReplacementPayout,
  settleLaterPayouts,
  releaseDropHold,
} from '../vendor-payouts/payout-sync.js';
import {
  lapseReplacementIncentives,
  onSide,
  releaseIncentiveHold,
} from '../incentives/incentive-sync.js';
import {
  NO_DEADLINE_DAYS,
  NEVER_JOINED,
  NOT_DROPPED,
  openReplacementCase,
  REPLACEMENT_LEFT,
  ReplacementCasesService,
} from './replacement-cases.service.js';

vi.mock('../vendor-payouts/payout-sync.js', () => ({
  releaseDropHold: vi.fn(),
  cancelReplacementPayout: vi.fn(),
  capEarlierPayouts: vi.fn(),
  lockLaterSeat: vi.fn(),
  lockReplacementVendor: vi.fn(),
  originalPayoutStands: vi.fn(),
  reduceReplacementPayout: vi.fn(),
  settleLaterPayouts: vi.fn(),
}));
vi.mock('../incentives/incentive-sync.js', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  releaseIncentiveHold: vi.fn(),
  lapseReplacementIncentives: vi.fn(),
}));
const uniqueViolation = () =>
  new Prisma.PrismaClientKnownRequestError('x', {
    code: 'P2002',
    clientVersion: '7',
  });

const AGENCY = '00000000-0000-4000-8000-000000000001';
const NOW = new Date('2026-11-26T06:00:00.000Z');
const day = (d: string) => new Date(`${d}T00:00:00.000Z`);

const caller = (role: Role = 'MANAGER') => ({
  id: 'me',
  role,
  reportsToId: null,
  agencyId: AGENCY,
  recordScope: null,
  branch: null,
});

function joining(over: Record<string, unknown> = {}) {
  return {
    id: 'j1',
    joiningDate: day('2026-11-01'),
    droppedOn: day('2026-11-20'),
    rateSnapshotAt: null,
    rateFeePaise: null,
    rateFeePercentBp: null,
    rateReplacementDays: null,
    submission: {
      stage: 'DROPPED',
      requirement: {
        approvalStatus: 'APPROVED',
        feePaise: null,
        feePercentBp: null,
        replacementDays: 90,
        client: { replacementDeadlineDays: 30 },
      },
      _count: { stageChanges: 1 },
      stageChanges: [],
    },
    ...over,
  };
}

const brief = {
  id: 'j1',
  joiningDate: day('2026-11-01'),
  submission: {
    candidate: { id: 'c', code: 'CAND-0001', name: 'Deepa' },
    requirement: { client: { id: 'cl', code: 'CL-1', name: 'Acme' } },
  },
};

function mock(
  over: { joining?: ReturnType<typeof joining> | null; existing?: object } = {},
) {
  const prisma = {
    joining: {
      findFirst: vi
        .fn()
        .mockResolvedValue(
          over.joining === undefined ? joining() : over.joining,
        ),
    },
    replacementCase: {
      findFirst: vi.fn().mockResolvedValue(over.existing ?? null),
      create: vi.fn().mockResolvedValue({ id: 'case1' }),
      findUniqueOrThrow: vi.fn().mockResolvedValue({
        id: 'case1',
        status: 'OPEN',
        deadlineOn: day('2027-02-24'),
        note: null,
        createdAt: NOW,
        closedAt: null,
        openedBy: { id: 'me', name: 'Deepa' },
        reminderEmails: [],
        originalJoining: { ...brief, vendorPayouts: [] },
        replacementJoining: null,
      }),
    },
  };
  const service = new ReplacementCasesService(
    prisma as unknown as PrismaService,
  );
  return { prisma, service };
}

describe('ReplacementCasesService.open after T-2365', () => {
  it('looks the joining up under the write scope and the live rule, 404 outside it', async () => {
    const { prisma, service } = mock({ joining: null });
    await expect(service.open(caller('TL'), 'j1', NOW)).rejects.toThrow(
      new NotFoundException('This joining was not found.'),
    );
    expect(prisma.joining.findFirst.mock.calls[0]?.[0].where).toEqual({
      AND: [
        { id: 'j1' },
        joiningsReach(caller('TL'), true),
        { submission: LIVE_SUBMISSION },
      ],
    });
    expect(prisma.replacementCase.create).not.toHaveBeenCalled();
  });

  it('opens the case: deadline today plus the JD days, opened by the caller, and returns it', async () => {
    const { prisma, service } = mock();
    const res = await service.open(caller(), 'j1', NOW);
    expect(prisma.replacementCase.create).toHaveBeenCalledWith({
      data: {
        originalJoiningId: 'j1',
        deadlineOn: day('2027-02-24'),
        openedById: 'me',
      },
      select: { id: true },
    });
    expect(
      prisma.replacementCase.findUniqueOrThrow.mock.calls[0]?.[0].where,
    ).toEqual({ id: 'case1' });
    expect(res).toMatchObject({
      id: 'case1',
      status: 'OPEN',
      deadlineOn: '2027-02-24',
      daysLeft: 90,
      overdue: false,
    });
  });

  it('is 400 for a candidate who has not dropped', async () => {
    const j = joining();
    j.submission.stage = 'JOINED';
    const { prisma, service } = mock({ joining: j });
    await expect(service.open(caller(), 'j1', NOW)).rejects.toThrow(
      new BadRequestException(NOT_DROPPED),
    );
    expect(prisma.replacementCase.create).not.toHaveBeenCalled();
  });

  it('is 400 for a candidate dropped inside the period who never joined (T-2508)', async () => {
    const j = joining();
    j.submission._count.stageChanges = 0;
    const { prisma, service } = mock({ joining: j });
    await expect(service.open(caller(), 'j1', NOW)).rejects.toThrow(
      new BadRequestException(NEVER_JOINED),
    );
    expect(prisma.replacementCase.create).not.toHaveBeenCalled();
    expect(
      prisma.joining.findFirst.mock.calls[0]?.[0].select.submission.select
        ._count,
    ).toEqual({ select: { stageChanges: { where: { toStage: 'JOINED' } } } });
  });

  it('is 400 with the clause reason outside the replacement period', async () => {
    const { service } = mock({
      joining: joining({ droppedOn: day('2027-02-15') }),
    });
    await expect(service.open(caller(), 'j1', NOW)).rejects.toThrow(
      'No replacement is owed: the candidate dropped on 15 Feb 2027, after the 90-day replacement period ended on 30 Jan 2027.',
    );
  });

  it('takes the drop day from the move to Dropped when the joining has none', async () => {
    const j = joining({ droppedOn: null });
    j.submission.stageChanges = [
      { createdAt: new Date('2027-03-01T05:00:00.000Z') },
    ] as never;
    const { service } = mock({ joining: j });
    await expect(service.open(caller(), 'j1', NOW)).rejects.toThrow(
      /dropped on 1 Mar 2027/,
    );
  });

  it('is 400 without deadline days', async () => {
    const j = joining({ rateSnapshotAt: NOW, rateReplacementDays: 60 });
    j.submission.requirement.replacementDays = null as unknown as number;
    j.submission.requirement.client.replacementDeadlineDays =
      null as unknown as number;
    const { service } = mock({ joining: j });
    await expect(service.open(caller(), 'j1', NOW)).rejects.toThrow(
      new BadRequestException(NO_DEADLINE_DAYS),
    );
  });

  it('is 409 on a second open while a case not cancelled exists', async () => {
    const { prisma, service } = mock({ existing: { id: 'old' } });
    await expect(service.open(caller(), 'j1', NOW)).rejects.toThrow(
      new ConflictException(
        'A replacement case is already open for this joining.',
      ),
    );
    expect(prisma.replacementCase.create).not.toHaveBeenCalled();
  });
});

/** The case each joining came from, as `earlierSeatJoinings` reads it, and the one it was replaced by (`seatFrom`). */
function seatOf(replaced: Record<string, string>) {
  return vi.fn(
    ({
      where,
    }: {
      where: { replacementJoiningId?: string; originalJoiningId?: string };
    }) => {
      const link = Object.entries(replaced).find(
        ([to, from]) =>
          to === where.replacementJoiningId || from === where.originalJoiningId,
      );
      return Promise.resolve(
        link
          ? { replacementJoiningId: link[0], originalJoiningId: link[1] }
          : null,
      );
    },
  );
}

describe('ReplacementCasesService.link: one seat, one incentive (T-1747, T-2367aa)', () => {
  const caseRow = (status = 'OPEN') => ({
    status,
    originalJoiningId: 'j1',
    originalJoining: {
      submission: { candidateId: 'c1', requirement: { clientId: 'cl' } },
    },
  });

  function linkMock(
    over: {
      found?: ReturnType<typeof caseRow> | null;
      replacement?: object | null;
      liveOriginal?: number;
      updated?: number;
      payoutsRestored?: number;
      originalPayout?: boolean;
      incentivesRestored?: number;
      /** Who each joining replaced, as the linked cases say. */
      seat?: Record<string, string>;
    } = {},
  ) {
    const { prisma, service } = mock();
    const tx = {
      $queryRaw: vi.fn().mockResolvedValue([{ stage: 'JOINED' }]),
      replacementCase: {
        updateMany: vi.fn().mockResolvedValue({ count: over.updated ?? 1 }),
        findFirst: seatOf(over.seat ?? { j2: 'j1' }),
        // No monthly slab here: `second-drop-money.spec.ts` links beside one.
        findMany: vi.fn().mockResolvedValue([]),
      },
      incentive: {
        count: vi.fn().mockResolvedValue(over.liveOriginal ?? 0),
      },
    };
    vi.mocked(releaseDropHold)
      .mockReset()
      .mockResolvedValue(over.payoutsRestored ?? 0);
    vi.mocked(cancelReplacementPayout).mockReset();
    vi.mocked(reduceReplacementPayout).mockReset();
    vi.mocked(originalPayoutStands)
      .mockReset()
      .mockResolvedValue(over.originalPayout ?? false);
    vi.mocked(releaseIncentiveHold)
      .mockReset()
      .mockResolvedValue(over.incentivesRestored ?? 0);
    vi.mocked(lapseReplacementIncentives).mockReset().mockResolvedValue(1);
    const db = prisma as unknown as Record<string, unknown>;
    (db.replacementCase as Record<string, unknown>).findFirst = vi
      .fn()
      .mockResolvedValue(over.found === undefined ? caseRow() : over.found);
    (db.joining as Record<string, unknown>).findFirst = vi
      .fn()
      .mockResolvedValue(
        over.replacement === undefined
          ? {
              id: 'j2',
              submission: {
                candidateId: 'c2',
                requirement: { clientId: 'cl' },
              },
            }
          : over.replacement,
      );
    db.$transaction = vi.fn((fn: (t: typeof tx) => Promise<unknown>) => fn(tx));
    return { prisma, service, tx };
  }

  it("after a Full drop nothing is restored, yet the original incentive stands, so the replacement's own lapses", async () => {
    const { service, tx } = linkMock({
      incentivesRestored: 0,
      liveOriginal: 1,
    });
    await service.link(caller(), 'case1', 'j2', NOW);
    expect(releaseIncentiveHold).toHaveBeenCalledWith(
      tx,
      { joiningId: 'j1' },
      'me',
    );
    expect(tx.incentive.count).toHaveBeenCalledWith({
      where: {
        joiningId: { in: ['j1'] },
        status: { in: ['PENDING', 'APPROVED', 'PAID'] },
        ...onSide('RECRUITER'),
      },
    });
    expect(lapseReplacementIncentives).toHaveBeenCalledWith(
      tx,
      'j2',
      'me',
      'RECRUITER',
    );
  });

  it("lapses the replacement's own when a held or cut original incentive is restored (Zero, Pro rata)", async () => {
    const { service, tx } = linkMock({
      incentivesRestored: 1,
      liveOriginal: 1,
    });
    await service.link(caller(), 'case1', 'j2', NOW);
    expect(lapseReplacementIncentives).toHaveBeenCalledWith(
      tx,
      'j2',
      'me',
      'RECRUITER',
    );
  });

  it('lapses only the side whose original incentive stands: the Team Lead keeps theirs on the replacement (T-2544)', async () => {
    const { service, tx } = linkMock({});
    // Asked for the Recruiter's side, then for the Team Lead's.
    tx.incentive.count.mockResolvedValueOnce(1).mockResolvedValueOnce(0);
    await service.link(caller(), 'case1', 'j2', NOW);
    expect(tx.incentive.count.mock.calls[1][0].where).toMatchObject(
      onSide('TL'),
    );
    expect(vi.mocked(lapseReplacementIncentives).mock.calls).toEqual([
      [tx, 'j2', 'me', 'RECRUITER'],
    ]);
  });

  it('asks everyone who took the seat after the replacement too, nearest first (T-2545f)', async () => {
    const { service, tx } = linkMock({
      liveOriginal: 1,
      seat: { j2: 'j1', j3: 'j2', j4: 'j3' },
    });
    await service.link(caller(), 'case1', 'j2', NOW);
    expect(
      vi
        .mocked(lapseReplacementIncentives)
        .mock.calls.map(([, id, , side]) => [id, side]),
    ).toEqual([
      ['j2', 'RECRUITER'],
      ['j2', 'TL'],
      ['j3', 'RECRUITER'],
      ['j3', 'TL'],
      ['j4', 'RECRUITER'],
      ['j4', 'TL'],
    ]);
    // D is asked over the whole chain before it.
    expect(tx.incentive.count.mock.calls.at(-1)?.[0].where.joiningId).toEqual({
      in: ['j3', 'j2', 'j1'],
    });
  });

  it('lapses the third joining of a seat whose first incentive stands: the whole chain is asked (T-2544)', async () => {
    const { service, tx } = linkMock({
      liveOriginal: 1,
      seat: { j2: 'j1', j1: 'j0' },
    });
    await service.link(caller(), 'case1', 'j2', NOW);
    expect(tx.incentive.count.mock.calls[0][0].where.joiningId).toEqual({
      in: ['j1', 'j0'],
    });
    expect(lapseReplacementIncentives).toHaveBeenCalledWith(
      tx,
      'j2',
      'me',
      'RECRUITER',
    );
  });

  it("keeps the replacement's own when the original has no live incentive (lapsed or never raised)", async () => {
    const { service } = linkMock({ incentivesRestored: 0, liveOriginal: 0 });
    await service.link(caller(), 'case1', 'j2', NOW);
    expect(lapseReplacementIncentives).not.toHaveBeenCalled();
  });

  it('closes the case FULFILLED with the replacement and cancels its payout when the restored original stands (held, unchanged)', async () => {
    const { service, tx } = linkMock({
      payoutsRestored: 1,
      originalPayout: true,
    });
    await service.link(caller(), 'case1', 'j2', NOW);
    expect(tx.replacementCase.updateMany).toHaveBeenCalledWith({
      where: { id: 'case1', status: 'OPEN' },
      data: {
        status: 'FULFILLED',
        replacementJoiningId: 'j2',
        closedById: 'me',
        closedAt: NOW,
      },
    });
    expect(releaseDropHold).toHaveBeenCalledWith(tx, { joiningId: 'j1' }, 'me');
    // Asked after the release, so a payout restored just now counts.
    expect(vi.mocked(releaseDropHold).mock.invocationCallOrder[0]).toBeLessThan(
      vi.mocked(originalPayoutStands).mock.invocationCallOrder[0],
    );
    expect(originalPayoutStands).toHaveBeenCalledWith(tx, 'j1');
    expect(cancelReplacementPayout).toHaveBeenCalledWith(tx, 'j2', 'me');
    // Asked last: what the replacement keeps is known only then (T-2545).
    expect(capEarlierPayouts).toHaveBeenLastCalledWith(tx, 'j2', 'me');
    expect(
      vi.mocked(cancelReplacementPayout).mock.invocationCallOrder[0],
    ).toBeLessThan(
      vi.mocked(capEarlierPayouts).mock.invocationCallOrder.at(-1) ?? 0,
    );
    // Whoever took the seat after the replacement already (T-2545e): locked before the case, settled before the cap.
    expect(vi.mocked(lockLaterSeat).mock.lastCall).toEqual([tx, 'j2']);
    expect(
      vi.mocked(lockLaterSeat).mock.invocationCallOrder.at(-1),
    ).toBeLessThan(tx.replacementCase.updateMany.mock.invocationCallOrder[0]);
    expect(vi.mocked(settleLaterPayouts).mock.lastCall).toEqual([
      tx,
      'j2',
      'me',
    ]);
    expect(
      vi.mocked(settleLaterPayouts).mock.invocationCallOrder.at(-1),
    ).toBeLessThan(
      vi.mocked(capEarlierPayouts).mock.invocationCallOrder.at(-1) ?? 0,
    );
  });

  it('cancels the replacement payout when the original was paid before the drop: nothing restored, yet it stands (no double pay)', async () => {
    const { service, tx } = linkMock({
      payoutsRestored: 0,
      originalPayout: true,
    });
    await service.link(caller(), 'case1', 'j2', NOW);
    expect(cancelReplacementPayout).toHaveBeenCalledWith(tx, 'j2', 'me');
    expect(reduceReplacementPayout).not.toHaveBeenCalled();
  });

  it('keeps the replacement payout when the original does not stand (cancelled, or taken back by an approved liability, or none)', async () => {
    const { service, tx } = linkMock({
      payoutsRestored: 0,
      originalPayout: false,
    });
    await service.link(caller(), 'case1', 'j2', NOW);
    expect(originalPayoutStands).toHaveBeenCalled();
    expect(cancelReplacementPayout).not.toHaveBeenCalled();
    // Less what an approved liability left the original, after the link is written (T-2545).
    expect(reduceReplacementPayout).toHaveBeenCalledWith(tx, 'j2', 'me');
    expect(
      tx.replacementCase.updateMany.mock.invocationCallOrder[0],
    ).toBeLessThan(
      vi.mocked(reduceReplacementPayout).mock.invocationCallOrder[0],
    );
  });

  it('is 404 for a case outside the write scope, and touches nothing', async () => {
    const { prisma, service } = linkMock({ found: null });
    await expect(
      service.link(caller('RECRUITER'), 'case1', 'j2', NOW),
    ).rejects.toThrow(NotFoundException);
    expect(
      (prisma as unknown as { $transaction: ReturnType<typeof vi.fn> })
        .$transaction,
    ).not.toHaveBeenCalled();
  });

  it('is 409 for a closed case, and 409 when the case closed meanwhile (no incentive touched)', async () => {
    await expect(
      linkMock({ found: caseRow('FULFILLED') }).service.link(
        caller(),
        'case1',
        'j2',
        NOW,
      ),
    ).rejects.toThrow(
      new ConflictException('This replacement case is already closed.'),
    );
    const raced = linkMock({ updated: 0, liveOriginal: 1 });
    await expect(
      raced.service.link(caller(), 'case1', 'j2', NOW),
    ).rejects.toThrow(
      new ConflictException('This replacement case is already closed.'),
    );
    expect(lapseReplacementIncentives).not.toHaveBeenCalled();
  });

  it('is 400 for the original itself or a joining at another client, 404 for one not joined or out of scope', async () => {
    await expect(
      linkMock().service.link(caller(), 'case1', 'j1', NOW),
    ).rejects.toThrow(BadRequestException);
    await expect(
      linkMock({
        replacement: {
          id: 'j2',
          submission: { requirement: { clientId: 'other' } },
        },
      }).service.link(caller(), 'case1', 'j2', NOW),
    ).rejects.toThrow(
      new BadRequestException(
        'The replacement must be a joining at the same client.',
      ),
    );
    await expect(
      linkMock({
        replacement: {
          id: 'j3',
          submission: { candidateId: 'c1', requirement: { clientId: 'cl' } },
        },
      }).service.link(caller(), 'case1', 'j3', NOW),
    ).rejects.toThrow(
      new BadRequestException('The replacement must be a different candidate.'),
    );
    await expect(
      linkMock({ replacement: null }).service.link(
        caller(),
        'case1',
        'j2',
        NOW,
      ),
    ).rejects.toThrow(NotFoundException);
    expect(lapseReplacementIncentives).not.toHaveBeenCalled();
  });
});

describe('ReplacementCasesService.link: unique violations (T-backend-audit)', () => {
  function violation(target: string) {
    return new Prisma.PrismaClientKnownRequestError('unique', {
      code: 'P2002',
      clientVersion: 'x',
      meta: { target: [target] },
    });
  }
  function failing(error: unknown) {
    const { prisma, service } = mock();
    const db = prisma as unknown as Record<string, Record<string, unknown>>;
    db.replacementCase.findFirst = vi.fn().mockResolvedValue({
      status: 'OPEN',
      originalJoiningId: 'j1',
      originalJoining: {
        submission: { candidateId: 'c1', requirement: { clientId: 'cl' } },
      },
    });
    db.joining.findFirst = vi.fn().mockResolvedValue({
      id: 'j2',
      submission: { candidateId: 'c2', requirement: { clientId: 'cl' } },
    });
    (db as Record<string, unknown>).$transaction = vi
      .fn()
      .mockRejectedValue(error);
    return service;
  }

  it('is 409 when the replacement joining already replaces another case', async () => {
    await expect(
      failing(violation('replacementJoiningId')).link(
        caller(),
        'case1',
        'j2',
        NOW,
      ),
    ).rejects.toThrow(
      new ConflictException('This joining already replaces another candidate.'),
    );
  });

  it('rethrows a unique violation on any other constraint', async () => {
    const other = violation('something_else');
    await expect(
      failing(other).link(caller(), 'case1', 'j2', NOW),
    ).rejects.toBe(other);
  });
});

describe('ReplacementCasesService: a cancelled case keeps the incentive as it is (T-2367aaa, D-22367a)', () => {
  const caseRow = (status = 'OPEN') => ({
    status,
    originalJoiningId: 'j1',
    originalJoining: {
      submission: { candidateId: 'c1', requirement: { clientId: 'cl' } },
    },
  });

  function cancelMock(updated = 1, status = 'OPEN') {
    const { prisma, service } = mock();
    const db = prisma as unknown as Record<string, Record<string, unknown>>;
    db.replacementCase.findFirst = vi.fn().mockResolvedValue(caseRow(status));
    db.replacementCase.updateMany = vi
      .fn()
      .mockResolvedValue({ count: updated });
    const incentive = {
      updateMany: vi.fn(),
      update: vi.fn(),
      count: vi.fn(),
    };
    db.incentive = incentive;
    const transaction = vi.fn();
    (db as Record<string, unknown>).$transaction = transaction;
    vi.mocked(releaseIncentiveHold).mockReset();
    vi.mocked(lapseReplacementIncentives).mockReset();
    vi.mocked(releaseDropHold).mockReset();
    return { prisma: db, service, incentive, transaction };
  }

  it('closes the case CANCELLED and never holds, cuts, restores or lapses an incentive', async () => {
    const { prisma, service, incentive, transaction } = cancelMock();
    await service.cancel(caller(), 'case1', { reason: 'No replacement.' }, NOW);
    expect(prisma.replacementCase.updateMany).toHaveBeenCalledWith({
      where: { id: 'case1', status: 'OPEN' },
      data: {
        status: 'CANCELLED',
        note: 'No replacement.',
        closedById: 'me',
        closedAt: NOW,
      },
    });
    expect(incentive.updateMany).not.toHaveBeenCalled();
    expect(incentive.update).not.toHaveBeenCalled();
    expect(transaction).not.toHaveBeenCalled();
    expect(releaseIncentiveHold).not.toHaveBeenCalled();
    expect(lapseReplacementIncentives).not.toHaveBeenCalled();
    expect(releaseDropHold).not.toHaveBeenCalled();
  });

  it('is 409 for a case already closed, and touches no incentive', async () => {
    const { service, incentive } = cancelMock(0, 'CANCELLED');
    await expect(
      service.cancel(caller(), 'case1', { reason: 'Again.' }, NOW),
    ).rejects.toThrow(ConflictException);
    expect(incentive.updateMany).not.toHaveBeenCalled();
  });

  it('is 404 for a case outside the write scope', async () => {
    const { prisma, service } = cancelMock();
    prisma.replacementCase.findFirst = vi.fn().mockResolvedValue(null);
    await expect(
      service.cancel(caller('RECRUITER'), 'case1', { reason: 'No.' }, NOW),
    ).rejects.toThrow(NotFoundException);
    expect(prisma.replacementCase.updateMany).not.toHaveBeenCalled();
  });

  it('lets a new case open after a cancel: only a case not cancelled blocks it', async () => {
    const { prisma, service } = mock();
    await service.open(caller(), 'j1', NOW);
    expect(prisma.replacementCase.findFirst).toHaveBeenCalledWith({
      where: { originalJoiningId: 'j1', status: { not: 'CANCELLED' } },
      select: { id: true },
    });
    expect(prisma.replacementCase.create).toHaveBeenCalledOnce();
  });

  it('a replacement linked to the new case follows the one-seat rule: the original still stands, so the replacement lapses', async () => {
    const { prisma, service } = mock();
    const tx = {
      $queryRaw: vi.fn().mockResolvedValue([{ stage: 'JOINED' }]),
      replacementCase: {
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
        findFirst: seatOf({ j2: 'j1' }),
        // No monthly slab here: `second-drop-money.spec.ts` links beside one.
        findMany: vi.fn().mockResolvedValue([]),
      },
      incentive: { count: vi.fn().mockResolvedValue(1) },
    };
    vi.mocked(releaseDropHold).mockReset().mockResolvedValue(0);
    vi.mocked(cancelReplacementPayout).mockReset();
    vi.mocked(reduceReplacementPayout).mockReset();
    vi.mocked(originalPayoutStands).mockReset().mockResolvedValue(false);
    vi.mocked(releaseIncentiveHold).mockReset().mockResolvedValue(0);
    vi.mocked(lapseReplacementIncentives).mockReset().mockResolvedValue(1);
    const db = prisma as unknown as Record<string, Record<string, unknown>>;
    db.replacementCase.findFirst = vi.fn().mockResolvedValue(caseRow('OPEN'));
    db.joining.findFirst = vi.fn().mockResolvedValue({
      id: 'j2',
      submission: { candidateId: 'c2', requirement: { clientId: 'cl' } },
    });
    (db as Record<string, unknown>).$transaction = vi.fn(
      (fn: (t: typeof tx) => Promise<unknown>) => fn(tx),
    );
    await service.link(caller(), 'case2', 'j2', NOW);
    expect(tx.replacementCase.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'case2', status: 'OPEN' },
      }),
    );
    expect(tx.incentive.count).toHaveBeenCalledWith({
      where: {
        joiningId: { in: ['j1'] },
        status: { in: ['PENDING', 'APPROVED', 'PAID'] },
        ...onSide('RECRUITER'),
      },
    });
    expect(lapseReplacementIncentives).toHaveBeenCalledWith(
      tx,
      'j2',
      'me',
      'RECRUITER',
    );
  });
});

describe('ReplacementCasesService.emails (T-2414)', () => {
  const attempt = (over: Record<string, unknown>) => ({
    id: 'e1',
    createdAt: NOW,
    toEmails: 'rec@example.test',
    ccEmails: '',
    status: 'FAILED',
    error: 'connect ECONNREFUSED 127.0.0.1:2599',
    sentBy: { id: 'me', name: 'Deepa' },
    ...over,
  });

  function emailsMock(found: object | null, rows: object[]) {
    const prisma = {
      replacementCase: { findFirst: vi.fn().mockResolvedValue(found) },
      replacementReminderEmail: {
        findMany: vi.fn().mockResolvedValue(rows),
        count: vi.fn().mockResolvedValue(rows.length),
      },
      $transaction: vi.fn((ops: Promise<unknown>[]) => Promise.all(ops)),
    };
    return {
      prisma,
      service: new ReplacementCasesService(prisma as unknown as PrismaService),
    };
  }

  it('shows a stored relay reason as the plain sentence and a sent row with no error', async () => {
    const { service } = emailsMock({ id: 'case1' }, [
      attempt({}),
      attempt({ id: 'e2', status: 'SENT', error: null }),
    ]);
    const page = await service.emails(caller(), 'case1', {
      page: 1,
      pageSize: 10,
    });
    expect(page.items.map((i) => i.error)).toEqual([
      'The email could not be sent.',
      null,
    ]);
    expect(JSON.stringify(page)).not.toMatch(/ECONNREFUSED|127\.0\.0\.1/);
  });

  it('is 404 for a case outside the caller scope, with no read of attempts', async () => {
    const { service, prisma } = emailsMock(null, []);
    await expect(
      service.emails(caller(), 'case1', { page: 1, pageSize: 10 }),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.replacementReminderEmail.findMany).not.toHaveBeenCalled();
  });
});

describe('ReplacementCasesService branches (r2-20)', () => {
  const caseRow = (over: Record<string, unknown> = {}) => ({
    id: 'case1',
    status: 'OPEN',
    deadlineOn: day('2026-12-10'),
    note: null,
    createdAt: NOW,
    closedAt: null,
    openedBy: { id: 'me', name: 'Deepa' },
    reminderEmails: [],
    originalJoining: { ...brief, vendorPayouts: [] },
    replacementJoining: null,
    ...over,
  });
  const writableRow = (status = 'OPEN') => ({
    status,
    originalJoiningId: 'j1',
    originalJoining: { submission: { requirement: { clientId: 'cl' } } },
  });

  function setup() {
    const tx = {
      $queryRaw: vi.fn().mockResolvedValue([{ stage: 'JOINED' }]),
      replacementCase: {
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
        findFirst: seatOf({ j2: 'j1' }),
        // No monthly slab here: `second-drop-money.spec.ts` links beside one.
        findMany: vi.fn().mockResolvedValue([]),
      },
      incentive: { count: vi.fn().mockResolvedValue(0) },
    };
    const prisma = {
      joining: { findFirst: vi.fn(), findMany: vi.fn().mockResolvedValue([]) },
      replacementCase: {
        findMany: vi.fn().mockResolvedValue([]),
        count: vi.fn().mockResolvedValue(0),
        findFirst: vi.fn().mockResolvedValue(writableRow()),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
        findUniqueOrThrow: vi.fn().mockResolvedValue(caseRow()),
      },
      replacementReminderEmail: {
        findMany: vi.fn().mockResolvedValue([]),
        count: vi.fn().mockResolvedValue(0),
      },
      $transaction: vi.fn((arg: unknown) =>
        typeof arg === 'function'
          ? (arg as (t: typeof tx) => unknown)(tx)
          : Promise.all(arg as Promise<unknown>[]),
      ),
    };
    vi.mocked(releaseDropHold).mockReset().mockResolvedValue(0);
    vi.mocked(cancelReplacementPayout).mockReset();
    vi.mocked(reduceReplacementPayout).mockReset();
    vi.mocked(originalPayoutStands).mockReset().mockResolvedValue(false);
    vi.mocked(releaseIncentiveHold).mockReset().mockResolvedValue(0);
    vi.mocked(lapseReplacementIncentives).mockReset().mockResolvedValue(1);
    return {
      prisma,
      tx,
      service: new ReplacementCasesService(prisma as unknown as PrismaService),
    };
  }

  describe('list', () => {
    const query = (over: Record<string, unknown> = {}) => ({
      page: 1,
      pageSize: 10,
      ...over,
    });

    it('filters by status and candidate under the read scope, with the same where for count', async () => {
      const { prisma, service } = setup();
      await service.list(
        caller('TL'),
        query({ status: 'OPEN', candidateId: 'c1', page: 3, pageSize: 5 }),
        NOW,
      );
      const where = {
        AND: [
          {
            originalJoining: {
              AND: [
                joiningsReach(caller('TL')),
                { submission: LIVE_SUBMISSION },
              ],
            },
          },
          { status: 'OPEN' },
          { originalJoining: { submission: { candidateId: 'c1' } } },
        ],
      };
      expect(prisma.replacementCase.findMany).toHaveBeenCalledWith({
        where,
        select: expect.any(Object),
        orderBy: [{ status: 'asc' }, { deadlineOn: 'asc' }, { id: 'asc' }],
        skip: 10,
        take: 5,
      });
      expect(prisma.replacementCase.count).toHaveBeenCalledWith({ where });
    });

    it.each(['TL', 'RECRUITER'] as const)(
      'does not name to a %s a replacement who is a vendor’s candidate outside their reach (T-2486a)',
      async (role) => {
        const { prisma, service } = setup();
        const linked = (id: string, joiningId: string) =>
          caseRow({
            id,
            status: 'FULFILLED',
            replacementJoining: { ...brief, id: joiningId },
          });
        prisma.replacementCase.findMany.mockResolvedValue([
          linked('a', 'j2'),
          linked('b', 'j3'),
          caseRow({ id: 'c' }),
        ]);
        prisma.joining.findMany.mockResolvedValue([{ id: 'j3' }]);
        const { items } = await service.list(caller(role), query(), NOW);
        expect(items.map((i) => i.replacementJoining?.id ?? null)).toEqual([
          null,
          'j3',
          null,
        ]);
        expect(prisma.joining.findMany).toHaveBeenCalledTimes(1);
        expect(prisma.joining.findMany).toHaveBeenCalledWith({
          where: {
            AND: [
              { id: { in: ['j2', 'j3'] } },
              {
                OR: [
                  { submission: { candidate: { vendorId: null } } },
                  joiningsReach(caller(role)),
                ],
              },
            ],
          },
          select: { id: true },
          take: 2,
        });
      },
    );

    it('reaches the clients whose onboarding a Team Lead owns, to read and to write (T-2486a)', async () => {
      const { prisma, service } = setup();
      const lead = { ...caller('TL'), reportsToId: 'mgr' };
      const owned = onboardingJoiningScope(lead);
      expect(owned).toHaveProperty('submission.requirement.client');
      await service.list(lead, query(), NOW);
      expect(
        prisma.replacementCase.findMany.mock.calls[0][0].where.AND[0]
          .originalJoining.AND[0].OR[1],
      ).toEqual(owned);
      prisma.joining.findFirst.mockResolvedValue(null);
      await expect(service.open(lead, 'j1', NOW)).rejects.toThrow(
        NotFoundException,
      );
      expect(
        prisma.joining.findFirst.mock.calls[0][0].where.AND[1].OR[1],
      ).toEqual(owned);
    });

    it('adds no status or candidate term when none is given', async () => {
      const { prisma, service } = setup();
      const page = await service.list(caller(), query(), NOW);
      expect(
        prisma.replacementCase.findMany.mock.calls[0][0].where.AND,
      ).toEqual([expect.any(Object), {}, {}]);
      expect(page).toEqual({ items: [], total: 0, page: 1, pageSize: 10 });
    });

    it('counts days left for an open case in the India day, negative and overdue once past', async () => {
      const { prisma, service } = setup();
      prisma.replacementCase.findMany.mockResolvedValue([
        caseRow({ id: 'late', deadlineOn: day('2026-12-01') }),
        caseRow({ id: 'today', deadlineOn: day('2026-12-06') }),
        caseRow({ id: 'soon', deadlineOn: day('2026-12-08') }),
      ]);
      // 20:00 UTC on 5 Dec is already 6 Dec in India.
      const page = await service.list(
        caller(),
        query(),
        new Date('2026-12-05T20:00:00Z'),
      );
      expect(page.items.map((i) => [i.id, i.daysLeft, i.overdue])).toEqual([
        ['late', -5, true],
        ['today', 0, false],
        ['soon', 2, false],
      ]);
    });

    it('has no days left or overdue for a closed case, and shows closedAt', async () => {
      const { prisma, service } = setup();
      prisma.replacementCase.findMany.mockResolvedValue([
        caseRow({
          status: 'FULFILLED',
          deadlineOn: day('2026-12-01'),
          closedAt: new Date('2026-12-03T10:00:00Z'),
        }),
      ]);
      const [item] = (await service.list(caller(), query(), NOW)).items;
      expect(item).toMatchObject({
        daysLeft: null,
        overdue: false,
        closedAt: '2026-12-03T10:00:00.000Z',
        createdAt: NOW.toISOString(),
      });
    });

    it('has no replacement window without a replacement joining', async () => {
      const { prisma, service } = setup();
      prisma.replacementCase.findMany.mockResolvedValue([caseRow()]);
      const [item] = (await service.list(caller(), query(), NOW)).items;
      expect(item.replacementJoining).toBeNull();
      expect(item.replacementEndsOn).toBeNull();
      expect(item.closedAt).toBeNull();
    });

    it('restarts the period from the replacement’s joining day with the original’s length, or none without a stored end', async () => {
      const { prisma, service } = setup();
      const replacement = {
        ...brief,
        id: 'j2',
        joiningDate: day('2026-12-10'),
      };
      prisma.replacementCase.findMany.mockResolvedValue([
        caseRow({
          id: 'a',
          status: 'FULFILLED',
          replacementJoining: replacement,
          originalJoining: {
            ...brief,
            vendorPayouts: [{ replacementEndsOn: day('2027-01-30') }],
          },
        }),
        caseRow({
          id: 'b',
          status: 'FULFILLED',
          replacementJoining: replacement,
        }),
      ]);
      const { items } = await service.list(caller(), query(), NOW);
      // 2026-11-01 to 2027-01-30 is 90 days; 90 days after 2026-12-10 is 2027-03-10.
      expect(items[0].replacementEndsOn).toBe('2027-03-10');
      expect(items[0].replacementJoining).toEqual({
        id: 'j2',
        joiningDate: '2026-12-10',
        candidate: brief.submission.candidate,
      });
      expect(items[1].replacementEndsOn).toBeNull();
    });

    it('names who owes the replacement, recruiter and vendor, and keeps vendor out of candidate (T-2506)', async () => {
      const { prisma, service } = setup();
      const vendor = { id: 'v1', code: 4, name: 'Deepa Staffing' };
      const original = (sourcedBy: typeof vendor | null) => ({
        ...brief,
        submission: {
          ...brief.submission,
          owner: { id: 'rec', name: 'Deepa R' },
          candidate: { ...brief.submission.candidate, vendor: sourcedBy },
        },
        vendorPayouts: [],
      });
      prisma.joining.findMany.mockResolvedValue([{ id: 'j2' }]);
      prisma.replacementCase.findMany.mockResolvedValue([
        caseRow({ id: 'a', originalJoining: original(vendor) }),
        caseRow({
          id: 'b',
          originalJoining: original(null),
          replacementJoining: { ...brief, id: 'j2' },
        }),
      ]);
      const { items } = await service.list(caller('RECRUITER'), query(), NOW);
      expect(items[0].originalJoining).toEqual({
        id: 'j1',
        joiningDate: '2026-11-01',
        candidate: brief.submission.candidate,
        recruiter: { id: 'rec', name: 'Deepa R' },
        vendor,
      });
      expect(items[0].originalJoining.candidate).not.toHaveProperty('vendor');
      expect(items[1].originalJoining.vendor).toBeNull();
      expect(items[1].replacementJoining).not.toHaveProperty('recruiter');
      const args = prisma.replacementCase.findMany.mock.calls[0][0];
      expect(
        args.select.originalJoining.select.submission.select,
      ).toMatchObject({
        owner: { select: { id: true, name: true } },
        candidate: {
          select: {
            vendor: { select: { id: true, code: true, name: true } },
          },
        },
      });
      // The scope is the original joining's, unchanged.
      expect(args.where.AND[0]).toEqual({
        originalJoining: {
          AND: [
            joiningsReach(caller('RECRUITER')),
            { submission: LIVE_SUBMISSION },
          ],
        },
      });
    });

    it('shows the last sent reminder, or none', async () => {
      const { prisma, service } = setup();
      prisma.replacementCase.findMany.mockResolvedValue([
        caseRow({
          id: 'a',
          reminderEmails: [
            {
              createdAt: new Date('2026-12-02T05:00:00Z'),
              toEmails: 'rec@example.test',
              sentBy: { id: 'me', name: 'Deepa' },
            },
          ],
        }),
        caseRow({ id: 'b' }),
      ]);
      const { items } = await service.list(caller(), query(), NOW);
      expect(items[0].lastReminder).toEqual({
        at: '2026-12-02T05:00:00.000Z',
        by: { id: 'me', name: 'Deepa' },
        to: 'rec@example.test',
      });
      expect(items[1].lastReminder).toBeNull();
    });
  });

  describe('openReplacementCase', () => {
    function opening(
      joiningRow: ReturnType<typeof joining> | null,
      existing: object | null = null,
    ) {
      const { prisma } = mock({
        joining: joiningRow,
        existing: existing ?? undefined,
      });
      return prisma;
    }
    const run = (prisma: ReturnType<typeof mock>['prisma'], now: Date = NOW) =>
      openReplacementCase(
        prisma as unknown as Prisma.TransactionClient,
        { id: 'j1' },
        'me',
        now,
      );

    it('uses the joining’s drop day over the move to Dropped, and returns the placement', async () => {
      const j = joining({ droppedOn: day('2026-11-18') });
      j.submission.stageChanges = [
        { createdAt: new Date('2026-11-20T10:00:00Z') },
      ] as never;
      const result = await run(opening(j));
      expect(result).toMatchObject({
        status: 'OPENED',
        caseId: 'case1',
        placement: {
          joiningId: 'j1',
          joiningDay: '2026-11-01',
          dropDay: '2026-11-18',
          replacementDays: 90,
        },
      });
    });

    it('falls back to the India day of the move to Dropped when the joining has no drop day', async () => {
      // 20:00 UTC on 20 Nov is 21 Nov 01:30 in India.
      const j = joining({ droppedOn: null });
      j.submission.stageChanges = [
        { createdAt: new Date('2026-11-20T20:00:00Z') },
      ] as never;
      const result = await run(opening(j));
      expect(result).toMatchObject({
        status: 'OPENED',
        placement: { dropDay: '2026-11-21' },
      });
    });

    it('is refused when no drop day is known at all', async () => {
      const prisma = opening(joining({ droppedOn: null }));
      const result = await run(prisma);
      expect(result).toEqual({
        status: 'REFUSED',
        reason:
          'No replacement is owed: the drop date is not known. Enter it on the joining first.',
        joiningId: expect.any(String),
        // The clause refused: a drop-day correction may cancel an open case on it (the payout audit).
        outsideClause: true,
      });
      expect(prisma.replacementCase.create).not.toHaveBeenCalled();
    });

    it('is refused when the JD is not approved, so the clause has no days', async () => {
      const j = joining();
      j.submission.requirement.approvalStatus = 'PENDING';
      const result = await run(opening(j));
      expect(result).toEqual({
        status: 'REFUSED',
        reason:
          'No replacement is owed: this job has no approved replacement days.',
        joiningId: expect.any(String),
        outsideClause: true,
      });
    });

    it('reads the rate snapshot instead of the live JD when one was taken', async () => {
      const j = joining({ rateSnapshotAt: NOW, rateReplacementDays: 5 });
      j.submission.requirement.approvalStatus = 'PENDING';
      // Joined 1 Nov, dropped 20 Nov: outside a 5-day period.
      const result = await run(opening(j));
      expect(result).toMatchObject({
        status: 'REFUSED',
        reason: expect.stringContaining('after the 5-day replacement period'),
      });
    });

    it('falls back to the client’s deadline days when the JD has none', async () => {
      const j = joining({ rateSnapshotAt: NOW, rateReplacementDays: 90 });
      j.submission.requirement.replacementDays = null as unknown as number;
      j.submission.requirement.client.replacementDeadlineDays = 14;
      const prisma = opening(j);
      const result = await run(prisma);
      expect(result).toMatchObject({
        status: 'OPENED',
        deadlineOn: '2026-12-10',
      });
    });

    it('sets the deadline in the India day: 20:00 UTC is already the next day', async () => {
      const prisma = opening(joining());
      const result = await run(prisma, new Date('2026-11-26T20:00:00Z'));
      // 27 Nov in India, plus 90 days.
      expect(result).toMatchObject({
        status: 'OPENED',
        deadlineOn: '2027-02-25',
      });
      expect(
        prisma.replacementCase.create.mock.calls[0][0].data.deadlineOn,
      ).toEqual(day('2027-02-25'));
    });

    it('gives a deadline of today for zero deadline days', async () => {
      const j = joining();
      j.submission.requirement.replacementDays = 0;
      j.submission.stageChanges = [];
      // A zero-day clause: dropped on the joining day itself is inside the period.
      j.droppedOn = day('2026-11-01') as never;
      const result = await run(opening(j));
      expect(result).toMatchObject({
        status: 'OPENED',
        deadlineOn: '2026-11-26',
      });
    });

    it('answers NOT_FOUND without a joining and EXISTS when a case not cancelled is there', async () => {
      expect(await run(opening(null))).toEqual({ status: 'NOT_FOUND' });
      const prisma = opening(joining(), { id: 'old' });
      // The placement as the clause reads it now: a drop-day correction reprices the rule on it (the payout audit).
      expect(await run(prisma)).toMatchObject({
        status: 'EXISTS',
        placement: {
          joiningDay: expect.any(String),
          dropDay: expect.any(String),
        },
      });
      expect(prisma.replacementCase.create).not.toHaveBeenCalled();
    });

    it('answers EXISTS on a unique violation of the create, and rethrows any other error', async () => {
      const prisma = opening(joining());
      prisma.replacementCase.create.mockRejectedValue(uniqueViolation());
      expect(await run(prisma)).toMatchObject({ status: 'EXISTS' });
      const boom = new Error('connection lost');
      prisma.replacementCase.create.mockRejectedValue(boom);
      await expect(run(prisma)).rejects.toBe(boom);
    });

    it('is a 409 from open() when the create hits the unique index', async () => {
      const { prisma, service } = mock();
      prisma.replacementCase.create.mockRejectedValue(uniqueViolation());
      await expect(service.open(caller(), 'j1', NOW)).rejects.toThrow(
        new ConflictException(
          'A replacement case is already open for this joining.',
        ),
      );
    });
  });

  describe('link', () => {
    const joined = {
      id: 'j2',
      submission: { candidateId: 'c2', requirement: { clientId: 'cl' } },
    };

    it('looks the case up under the write scope, 404 when out of it', async () => {
      const { prisma, service } = setup();
      prisma.replacementCase.findFirst.mockResolvedValue(null);
      await expect(
        service.link(caller('RECRUITER'), 'case1', 'j2', NOW),
      ).rejects.toThrow(
        new NotFoundException('This replacement case was not found.'),
      );
      expect(prisma.replacementCase.findFirst.mock.calls[0][0].where).toEqual({
        AND: [
          { id: 'case1' },
          {
            originalJoining: {
              AND: [
                joiningsReach(caller('RECRUITER'), true),
                { submission: LIVE_SUBMISSION },
              ],
            },
          },
        ],
      });
    });

    it.each([[[{ stage: 'DROPPED' }]], [[]]])(
      'is 409 when the replacement left Joined or was archived before the lock: %j (T-2546)',
      async (locked) => {
        const { prisma, service, tx } = setup();
        prisma.joining.findFirst.mockResolvedValue({
          ...joined,
          submissionId: 's2',
        });
        tx.$queryRaw.mockResolvedValue(locked);
        await expect(
          service.link(caller(), 'case1', 'j2', NOW),
        ).rejects.toThrow(new ConflictException(REPLACEMENT_LEFT));
        expect(tx.$queryRaw.mock.calls[0]?.[1]).toBe('s2');
        expect(tx.replacementCase.updateMany).not.toHaveBeenCalled();
      },
    );

    it('is 409 for a closed case before any joining lookup', async () => {
      const { prisma, service } = setup();
      prisma.replacementCase.findFirst.mockResolvedValue(
        writableRow('CANCELLED'),
      );
      await expect(service.link(caller(), 'case1', 'j2', NOW)).rejects.toThrow(
        'This replacement case is already closed.',
      );
      expect(prisma.joining.findFirst).not.toHaveBeenCalled();
    });

    it('is 400 for the original itself without a joining lookup', async () => {
      const { prisma, service } = setup();
      await expect(service.link(caller(), 'case1', 'j1', NOW)).rejects.toThrow(
        new BadRequestException('The replacement must be a different joining.'),
      );
      expect(prisma.joining.findFirst).not.toHaveBeenCalled();
    });

    it('looks the replacement up as a joined, live joining under the write scope', async () => {
      const { prisma, service } = setup();
      prisma.joining.findFirst.mockResolvedValue(null);
      await expect(service.link(caller(), 'case1', 'j2', NOW)).rejects.toThrow(
        new NotFoundException(
          'The replacement joining was not found, or the candidate has not joined.',
        ),
      );
      expect(prisma.joining.findFirst.mock.calls[0][0].where).toEqual({
        AND: [{ id: 'j2' }, joiningsReach(caller(), true), JOINED_JOINING],
      });
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('is 409 "replaces another candidate" when the transaction hits a unique violation', async () => {
      const { prisma, tx, service } = setup();
      prisma.joining.findFirst.mockResolvedValue(joined);
      tx.replacementCase.updateMany.mockRejectedValue(
        new Prisma.PrismaClientKnownRequestError('x', {
          code: 'P2002',
          clientVersion: '7',
          meta: { target: ['replacementJoiningId'] },
        }),
      );
      await expect(service.link(caller(), 'case1', 'j2', NOW)).rejects.toThrow(
        new ConflictException(
          'This joining already replaces another candidate.',
        ),
      );
    });

    it('rethrows an error that is not a unique violation', async () => {
      const { prisma, tx, service } = setup();
      prisma.joining.findFirst.mockResolvedValue(joined);
      const boom = new Error('connection lost');
      tx.replacementCase.updateMany.mockRejectedValue(boom);
      await expect(service.link(caller(), 'case1', 'j2', NOW)).rejects.toBe(
        boom,
      );
    });

    it('releases nothing when the case closed meanwhile', async () => {
      const { prisma, tx, service } = setup();
      prisma.joining.findFirst.mockResolvedValue(joined);
      tx.replacementCase.updateMany.mockResolvedValue({ count: 0 });
      await expect(service.link(caller(), 'case1', 'j2', NOW)).rejects.toThrow(
        'This replacement case is already closed.',
      );
      expect(releaseDropHold).not.toHaveBeenCalled();
      expect(releaseIncentiveHold).not.toHaveBeenCalled();
    });

    it('releases the drop hold of the original, and cancels the replacement payout only when the original stands, not on the release count', async () => {
      const { prisma, tx, service } = setup();
      prisma.joining.findFirst.mockResolvedValue(joined);
      vi.mocked(releaseDropHold).mockResolvedValue(2);
      vi.mocked(originalPayoutStands).mockResolvedValue(true);
      await service.link(caller(), 'case1', 'j2', NOW);
      expect(releaseDropHold).toHaveBeenCalledWith(
        tx,
        { joiningId: 'j1' },
        'me',
      );
      expect(cancelReplacementPayout).toHaveBeenCalledWith(tx, 'j2', 'me');
      expect(releaseIncentiveHold).toHaveBeenCalledWith(
        tx,
        { joiningId: 'j1' },
        'me',
      );
      // Nothing restored but the original stands (paid before the drop): still cancelled.
      vi.mocked(cancelReplacementPayout).mockClear();
      vi.mocked(releaseDropHold).mockResolvedValue(0);
      await service.link(caller(), 'case1', 'j2', NOW);
      expect(cancelReplacementPayout).toHaveBeenCalledWith(tx, 'j2', 'me');
      // A hold lifted but the original does not stand: the replacement keeps its own.
      vi.mocked(cancelReplacementPayout).mockClear();
      vi.mocked(releaseDropHold).mockResolvedValue(1);
      vi.mocked(originalPayoutStands).mockResolvedValue(false);
      await service.link(caller(), 'case1', 'j2', NOW);
      expect(cancelReplacementPayout).not.toHaveBeenCalled();
    });

    it('returns the case re-read by id with the days left for the India day', async () => {
      const { prisma, service } = setup();
      prisma.joining.findFirst.mockResolvedValue(joined);
      prisma.replacementCase.findUniqueOrThrow.mockResolvedValue(
        caseRow({
          status: 'FULFILLED',
          closedAt: NOW,
          replacementJoining: { ...brief, id: 'j2' },
        }),
      );
      const result = await service.link(caller(), 'case1', 'j2', NOW);
      expect(
        prisma.replacementCase.findUniqueOrThrow.mock.calls[0][0].where,
      ).toEqual({
        id: 'case1',
      });
      expect(result).toMatchObject({
        status: 'FULFILLED',
        daysLeft: null,
        closedAt: NOW.toISOString(),
      });
    });
  });

  describe('cancel', () => {
    it('is 404 when the case is outside the write scope, without any update', async () => {
      const { prisma, service } = setup();
      prisma.replacementCase.findFirst.mockResolvedValue(null);
      await expect(
        service.cancel(caller('RECRUITER'), 'case1', { reason: 'No.' }, NOW),
      ).rejects.toThrow(
        new NotFoundException('This replacement case was not found.'),
      );
      expect(
        prisma.replacementCase.findFirst.mock.calls[0][0].where.AND[1],
      ).toEqual({
        originalJoining: {
          AND: [
            joiningsReach(caller('RECRUITER'), true),
            { submission: LIVE_SUBMISSION },
          ],
        },
      });
      expect(prisma.replacementCase.updateMany).not.toHaveBeenCalled();
    });

    it('is 409 when nothing was open to close, and does not re-read', async () => {
      const { prisma, service } = setup();
      prisma.replacementCase.updateMany.mockResolvedValue({ count: 0 });
      await expect(
        service.cancel(caller(), 'case1', { reason: 'No.' }, NOW),
      ).rejects.toThrow(
        new ConflictException('This replacement case is already closed.'),
      );
      expect(prisma.replacementCase.findUniqueOrThrow).not.toHaveBeenCalled();
    });

    it('closes the case with the reason, the caller and the time, and returns it', async () => {
      const { prisma, service } = setup();
      prisma.replacementCase.findUniqueOrThrow.mockResolvedValue(
        caseRow({ status: 'CANCELLED', note: 'No.', closedAt: NOW }),
      );
      const result = await service.cancel(
        caller(),
        'case1',
        { reason: 'No.' },
        NOW,
      );
      expect(prisma.replacementCase.updateMany).toHaveBeenCalledWith({
        where: { id: 'case1', status: 'OPEN' },
        data: {
          status: 'CANCELLED',
          note: 'No.',
          closedById: 'me',
          closedAt: NOW,
        },
      });
      expect(result).toMatchObject({
        status: 'CANCELLED',
        note: 'No.',
        daysLeft: null,
      });
    });
  });

  describe('emails', () => {
    it('reads the case under the read scope and pages attempts newest first', async () => {
      const { prisma, service } = setup();
      prisma.replacementCase.findFirst.mockResolvedValue({ id: 'case1' });
      prisma.replacementReminderEmail.findMany.mockResolvedValue([
        {
          id: 'e1',
          createdAt: NOW,
          toEmails: 'rec@example.test',
          ccEmails: 'mgr@example.test',
          status: 'SENT',
          error: null,
          sentBy: { id: 'me', name: 'Deepa' },
        },
      ]);
      prisma.replacementReminderEmail.count.mockResolvedValue(11);
      const page = await service.emails(caller('TL'), 'case1', {
        page: 2,
        pageSize: 10,
      });
      expect(prisma.replacementCase.findFirst.mock.calls[0][0].where).toEqual({
        AND: [
          { id: 'case1' },
          {
            originalJoining: {
              AND: [
                joiningsReach(caller('TL')),
                { submission: LIVE_SUBMISSION },
              ],
            },
          },
        ],
      });
      expect(prisma.replacementReminderEmail.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { replacementCaseId: 'case1' },
          orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
          skip: 10,
          take: 10,
        }),
      );
      expect(prisma.replacementReminderEmail.count).toHaveBeenCalledWith({
        where: { replacementCaseId: 'case1' },
      });
      expect(page).toEqual({
        items: [
          {
            id: 'e1',
            at: NOW.toISOString(),
            by: { id: 'me', name: 'Deepa' },
            to: 'rec@example.test',
            cc: 'mgr@example.test',
            status: 'SENT',
            error: null,
          },
        ],
        total: 11,
        page: 2,
        pageSize: 10,
      });
    });
  });
});
