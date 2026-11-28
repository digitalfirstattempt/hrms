import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import type { Role } from '@fa/shared';
import { describe, expect, it, vi } from 'vitest';
import { joiningWriteScope } from '../common/data-scope.js';
import { LIVE_SUBMISSION } from '../common/live-submission.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import {
  cancelReplacementPayout,
  releaseDropHold,
} from '../vendor-payouts/payout-sync.js';
import {
  lapseReplacementIncentives,
  releaseIncentiveHold,
} from '../incentives/incentive-sync.js';
import {
  NO_DEADLINE_DAYS,
  NOT_DROPPED,
  ReplacementCasesService,
} from './replacement-cases.service.js';

vi.mock('../vendor-payouts/payout-sync.js', () => ({
  releaseDropHold: vi.fn(),
  cancelReplacementPayout: vi.fn(),
}));
vi.mock('../incentives/incentive-sync.js', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  releaseIncentiveHold: vi.fn(),
  lapseReplacementIncentives: vi.fn(),
}));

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
        joiningWriteScope(caller('TL')),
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

describe('ReplacementCasesService.link: one seat, one incentive (T-1747, T-2367aa)', () => {
  const caseRow = (status = 'OPEN') => ({
    status,
    originalJoiningId: 'j1',
    originalJoining: {
      submission: { requirement: { clientId: 'cl' } },
    },
  });

  function linkMock(
    over: {
      found?: ReturnType<typeof caseRow> | null;
      replacement?: object | null;
      liveOriginal?: number;
      updated?: number;
      payoutsRestored?: number;
      incentivesRestored?: number;
    } = {},
  ) {
    const { prisma, service } = mock();
    const tx = {
      replacementCase: {
        updateMany: vi.fn().mockResolvedValue({ count: over.updated ?? 1 }),
      },
      incentive: {
        count: vi.fn().mockResolvedValue(over.liveOriginal ?? 0),
      },
    };
    vi.mocked(releaseDropHold)
      .mockReset()
      .mockResolvedValue(over.payoutsRestored ?? 0);
    vi.mocked(cancelReplacementPayout).mockReset();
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
          ? { id: 'j2', submission: { requirement: { clientId: 'cl' } } }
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
        joiningId: 'j1',
        status: { in: ['PENDING', 'APPROVED', 'PAID'] },
      },
    });
    expect(lapseReplacementIncentives).toHaveBeenCalledWith(tx, 'j2', 'me');
  });

  it("lapses the replacement's own when a held or cut original incentive is restored (Zero, Pro rata)", async () => {
    const { service, tx } = linkMock({
      incentivesRestored: 1,
      liveOriginal: 1,
    });
    await service.link(caller(), 'case1', 'j2', NOW);
    expect(lapseReplacementIncentives).toHaveBeenCalledWith(tx, 'j2', 'me');
  });

  it("keeps the replacement's own when the original has no live incentive (lapsed or never raised)", async () => {
    const { service } = linkMock({ incentivesRestored: 0, liveOriginal: 0 });
    await service.link(caller(), 'case1', 'j2', NOW);
    expect(lapseReplacementIncentives).not.toHaveBeenCalled();
  });

  it('closes the case FULFILLED with the replacement and cancels its payout only when the original payout is restored', async () => {
    const { service, tx } = linkMock({ payoutsRestored: 1 });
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
    expect(cancelReplacementPayout).toHaveBeenCalledWith(tx, 'j2', 'me');
    const again = linkMock({ payoutsRestored: 0 });
    await again.service.link(caller(), 'case1', 'j2', NOW);
    expect(cancelReplacementPayout).not.toHaveBeenCalled();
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

describe('ReplacementCasesService: a cancelled case keeps the incentive as it is (T-2367aaa, D-22367a)', () => {
  const caseRow = (status = 'OPEN') => ({
    status,
    originalJoiningId: 'j1',
    originalJoining: {
      submission: { requirement: { clientId: 'cl' } },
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
      replacementCase: {
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
      incentive: { count: vi.fn().mockResolvedValue(1) },
    };
    vi.mocked(releaseDropHold).mockReset().mockResolvedValue(0);
    vi.mocked(cancelReplacementPayout).mockReset();
    vi.mocked(releaseIncentiveHold).mockReset().mockResolvedValue(0);
    vi.mocked(lapseReplacementIncentives).mockReset().mockResolvedValue(1);
    const db = prisma as unknown as Record<string, Record<string, unknown>>;
    db.replacementCase.findFirst = vi.fn().mockResolvedValue(caseRow('OPEN'));
    db.joining.findFirst = vi.fn().mockResolvedValue({
      id: 'j2',
      submission: { requirement: { clientId: 'cl' } },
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
        joiningId: 'j1',
        status: { in: ['PENDING', 'APPROVED', 'PAID'] },
      },
    });
    expect(lapseReplacementIncentives).toHaveBeenCalledWith(tx, 'j2', 'me');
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
