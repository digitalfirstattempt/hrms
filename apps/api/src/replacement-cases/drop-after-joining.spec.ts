import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { OnboardingPerson } from '../clients/onboarding-owner.js';
import { createNotifications } from '../common/create-notifications.js';
import { LIVE_SUBMISSION } from '../common/live-submission.js';
import { Prisma } from '../generated/prisma/client.js';
import {
  caseOpenedMessage,
  droppedMessage,
  dropRecipientIds,
  onDropAfterJoining,
  type DropAfterJoining,
} from './drop-after-joining.js';

vi.mock('../common/create-notifications.js', () => ({
  createNotifications: vi.fn().mockResolvedValue(1),
}));

const AGENCY = '00000000-0000-4000-8000-000000000001';
const NOW = new Date('2026-11-26T06:00:00.000Z');
const day = (d: string) => new Date(`${d}T00:00:00.000Z`);

/** A joining on 1 Nov 2026 with 90 replacement days on an approved JD, dropped on 20 Nov 2026. */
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
      stageChanges: [{ createdAt: NOW }],
    },
    ...over,
  };
}

type Person = { id: string; reportsToId: string | null };

function submission(
  over: {
    owner?: Person;
    mapped?: Person | null;
    onboardingOwner?: OnboardingPerson | null;
    droppedOn?: Date | null;
  } = {},
) {
  return {
    owner: over.owner ?? { id: 'rec', reportsToId: 'tl' },
    joining: {
      droppedOn:
        over.droppedOn === undefined ? day('2026-11-20') : over.droppedOn,
    },
    candidate: {
      name: 'Deepa',
      vendor:
        over.mapped === undefined
          ? null
          : { recruiter: over.mapped === null ? null : over.mapped },
    },
    requirement: {
      client: {
        name: 'Acme',
        agencyId: AGENCY,
        managerId: 'mgr',
        onboardingOwner: over.onboardingOwner ?? null,
        agency: { onboardingOwner: null },
      },
    },
  };
}

function fakeTx(
  over: {
    joining?: ReturnType<typeof joining> | null;
    existing?: { id: string } | null;
    create?: ReturnType<typeof vi.fn>;
    submission?: ReturnType<typeof submission>;
    recipients?: { id: string }[];
    lastDropFrom?: string | null;
  } = {},
) {
  const sql: string[] = [];
  const tx = {
    $executeRaw: vi
      .fn()
      .mockImplementation(async (parts: TemplateStringsArray) => {
        sql.push(parts.join(''));
        return 0;
      }),
    joining: {
      findFirst: vi
        .fn()
        .mockResolvedValue(
          over.joining === undefined ? joining() : over.joining,
        ),
    },
    replacementCase: {
      findFirst: vi
        .fn()
        .mockResolvedValue(over.existing === undefined ? null : over.existing),
      create: over.create ?? vi.fn().mockResolvedValue({ id: 'case1' }),
    },
    submissionStageChange: {
      findFirst: vi
        .fn()
        .mockResolvedValue(
          over.lastDropFrom === undefined
            ? { fromStage: 'JOINED' }
            : over.lastDropFrom === null
              ? null
              : { fromStage: over.lastDropFrom },
        ),
    },
    submission: {
      findUniqueOrThrow: vi
        .fn()
        .mockResolvedValue(over.submission ?? submission()),
    },
    user: {
      findUniqueOrThrow: vi.fn().mockResolvedValue({ name: 'Tina' }),
      findMany: vi
        .fn()
        .mockResolvedValue(
          over.recipients ?? [{ id: 'rec' }, { id: 'tl' }, { id: 'mgr' }],
        ),
    },
  };
  return { tx: tx as unknown as Prisma.TransactionClient, raw: tx, sql };
}

const move = (over: Partial<DropAfterJoining> = {}): DropAfterJoining => ({
  submissionId: 's1',
  changedById: 'mover',
  trigger: 'MOVE',
  now: NOW,
  ...over,
});

const notices = () => vi.mocked(createNotifications).mock.calls;

beforeEach(() => {
  vi.mocked(createNotifications).mockClear();
  vi.mocked(createNotifications).mockResolvedValue(1);
});

describe('onDropAfterJoining: the replacement case (T-2365)', () => {
  it('opens one case for a drop inside the period, deadline today plus the JD days, opened by the mover', async () => {
    const { tx, raw, sql } = fakeTx();
    const outcome = await onDropAfterJoining(tx, move());
    expect(outcome).toEqual({
      status: 'OPENED',
      caseId: 'case1',
      deadlineOn: '2027-02-24',
    });
    expect(raw.joining.findFirst.mock.calls[0]?.[0].where).toEqual({
      submissionId: 's1',
      submission: LIVE_SUBMISSION,
    });
    expect(raw.replacementCase.findFirst).toHaveBeenCalledWith({
      where: { originalJoiningId: 'j1', status: { not: 'CANCELLED' } },
      select: { id: true },
    });
    expect(raw.replacementCase.create).toHaveBeenCalledTimes(1);
    expect(raw.replacementCase.create).toHaveBeenCalledWith({
      data: {
        originalJoiningId: 'j1',
        deadlineOn: day('2027-02-24'),
        openedById: 'mover',
      },
      select: { id: true },
    });
    // The case is kept (released), the notice runs in its own savepoint.
    expect(sql).toEqual([
      'SAVEPOINT drop_case',
      'RELEASE SAVEPOINT drop_case',
      'SAVEPOINT drop_notice',
      'RELEASE SAVEPOINT drop_notice',
    ]);
  });

  it("uses the client's deadline days when the JD has no live replacement days but the snapshot does", async () => {
    const j = joining({
      rateSnapshotAt: NOW,
      rateReplacementDays: 60,
    });
    j.submission.requirement.replacementDays = null as unknown as number;
    const { tx, raw } = fakeTx({ joining: j });
    const outcome = await onDropAfterJoining(tx, move());
    expect(outcome).toMatchObject({
      status: 'OPENED',
      deadlineOn: '2026-12-26',
    });
    expect(
      raw.replacementCase.create.mock.calls[0]?.[0].data.deadlineOn,
    ).toEqual(day('2026-12-26'));
  });

  it('opens a case on the last day of the period, both days counted', async () => {
    const { tx, raw } = fakeTx({
      joining: joining({ droppedOn: day('2027-01-30') }),
    });
    await onDropAfterJoining(tx, move());
    expect(raw.replacementCase.create).toHaveBeenCalledTimes(1);
  });

  it('opens none for a drop after the period, rolls the savepoint back and still tells the line', async () => {
    const { tx, raw, sql } = fakeTx({
      joining: joining({ droppedOn: day('2027-01-31') }),
    });
    const outcome = await onDropAfterJoining(tx, move());
    expect(outcome?.status).toBe('REFUSED');
    expect(raw.replacementCase.create).not.toHaveBeenCalled();
    expect(sql.slice(0, 2)).toEqual([
      'SAVEPOINT drop_case',
      'ROLLBACK TO SAVEPOINT drop_case',
    ]);
    expect(notices()[0]?.[1]).toEqual([
      expect.objectContaining({ kind: 'CANDIDATE_DROPPED_AFTER_JOINING' }),
      expect.objectContaining({ kind: 'CANDIDATE_DROPPED_AFTER_JOINING' }),
      expect.objectContaining({ kind: 'CANDIDATE_DROPPED_AFTER_JOINING' }),
    ]);
  });

  it('opens none without approved replacement days, or without deadline days', async () => {
    const unapproved = joining();
    unapproved.submission.requirement.approvalStatus = 'PENDING';
    const a = fakeTx({ joining: unapproved });
    expect((await onDropAfterJoining(a.tx, move()))?.status).toBe('REFUSED');
    expect(a.raw.replacementCase.create).not.toHaveBeenCalled();

    const noDays = joining({ rateSnapshotAt: NOW, rateReplacementDays: 60 });
    noDays.submission.requirement.replacementDays = null as unknown as number;
    noDays.submission.requirement.client.replacementDeadlineDays =
      null as unknown as number;
    const b = fakeTx({ joining: noDays });
    expect(await onDropAfterJoining(b.tx, move())).toEqual({
      status: 'REFUSED',
      reason: "Set this client's replacement deadline days first.",
    });
    expect(b.raw.replacementCase.create).not.toHaveBeenCalled();
  });

  it('opens none when the joining is not found (archived submission)', async () => {
    const { tx, raw } = fakeTx({ joining: null });
    expect(await onDropAfterJoining(tx, move())).toEqual({
      status: 'NOT_FOUND',
    });
    expect(raw.replacementCase.create).not.toHaveBeenCalled();
  });

  it('never opens a second case: one not cancelled already exists', async () => {
    const { tx, raw } = fakeTx({ existing: { id: 'old' } });
    expect(await onDropAfterJoining(tx, move())).toEqual({ status: 'EXISTS' });
    expect(raw.replacementCase.create).not.toHaveBeenCalled();
    expect(notices()[0]?.[1][0]).toMatchObject({
      kind: 'CANDIDATE_DROPPED_AFTER_JOINING',
    });
  });

  it('a case written meanwhile (unique violation) is EXISTS and the aborted insert is rolled back', async () => {
    const create = vi.fn().mockRejectedValue(
      new Prisma.PrismaClientKnownRequestError('Unique', {
        code: 'P2002',
        clientVersion: '7.10.0',
      }),
    );
    const { tx, sql } = fakeTx({ create });
    expect(await onDropAfterJoining(tx, move())).toEqual({ status: 'EXISTS' });
    expect(sql[1]).toBe('ROLLBACK TO SAVEPOINT drop_case');
  });

  it('any other error on the case fails the drop, after rolling back its savepoint', async () => {
    const create = vi.fn().mockRejectedValue(new Error('disk full'));
    const { tx, sql } = fakeTx({ create });
    await expect(onDropAfterJoining(tx, move())).rejects.toThrow('disk full');
    expect(sql).toEqual([
      'SAVEPOINT drop_case',
      'ROLLBACK TO SAVEPOINT drop_case',
    ]);
    expect(notices()).toHaveLength(0);
  });
});

describe('onDropAfterJoining: a corrected drop day (DROP_DAY)', () => {
  it('does nothing when the candidate dropped before joining', async () => {
    const { tx, raw } = fakeTx({ lastDropFrom: 'SELECTED' });
    expect(await onDropAfterJoining(tx, move({ trigger: 'DROP_DAY' }))).toBe(
      null,
    );
    expect(raw.submissionStageChange.findFirst).toHaveBeenCalledWith({
      where: { submissionId: 's1', toStage: 'DROPPED' },
      select: { fromStage: true },
      orderBy: { createdAt: 'desc' },
    });
    expect(raw.joining.findFirst).not.toHaveBeenCalled();
    expect(notices()).toHaveLength(0);
  });

  it('does nothing without a move to Dropped in the log', async () => {
    const { tx, raw } = fakeTx({ lastDropFrom: null });
    expect(await onDropAfterJoining(tx, move({ trigger: 'DROP_DAY' }))).toBe(
      null,
    );
    expect(raw.joining.findFirst).not.toHaveBeenCalled();
  });

  it('opens the case and tells the line when the new day is inside the period', async () => {
    const { tx, raw } = fakeTx();
    const outcome = await onDropAfterJoining(tx, move({ trigger: 'DROP_DAY' }));
    expect(outcome?.status).toBe('OPENED');
    expect(raw.replacementCase.create).toHaveBeenCalledTimes(1);
    expect(notices()[0]?.[1][0]).toMatchObject({
      kind: 'REPLACEMENT_CASE_OPENED',
    });
  });

  it('tells nobody when the correction opens no case (outside the period, or one already open)', async () => {
    const outside = fakeTx({
      joining: joining({ droppedOn: day('2027-03-01') }),
    });
    expect(
      (await onDropAfterJoining(outside.tx, move({ trigger: 'DROP_DAY' })))
        ?.status,
    ).toBe('REFUSED');
    const again = fakeTx({ existing: { id: 'old' } });
    expect(
      (await onDropAfterJoining(again.tx, move({ trigger: 'DROP_DAY' })))
        ?.status,
    ).toBe('EXISTS');
    expect(again.raw.replacementCase.create).not.toHaveBeenCalled();
    expect(notices()).toHaveLength(0);
  });
});

describe('onDropAfterJoining: the notice (T-2365)', () => {
  it('tells the recruiter, their manager and the onboarding owner, bound to the agency, with the case link', async () => {
    const { tx, raw } = fakeTx();
    await onDropAfterJoining(tx, move());
    expect(raw.user.findMany).toHaveBeenCalledWith({
      where: {
        archivedAt: null,
        agencyId: AGENCY,
        id: { in: ['rec', 'tl', 'mgr'] },
      },
      select: { id: true },
    });
    expect(raw.user.findUniqueOrThrow).toHaveBeenCalledWith({
      where: { id: 'mover' },
      select: { name: true },
    });
    const message =
      'Tina recorded that Deepa dropped after joining Acme on 20 Nov 2026. The drop is inside the replacement period, so a replacement case is open until 24 Feb 2027.';
    expect(notices()[0]?.[0]).toBe(tx);
    expect(notices()[0]?.[1]).toEqual([
      { userId: 'rec', kind: 'REPLACEMENT_CASE_OPENED', message },
      { userId: 'tl', kind: 'REPLACEMENT_CASE_OPENED', message },
      { userId: 'mgr', kind: 'REPLACEMENT_CASE_OPENED', message },
    ]);
  });

  it('uses the named onboarding owner when they may own the client', async () => {
    const { tx, raw } = fakeTx({
      submission: submission({
        onboardingOwner: {
          id: 'onb',
          role: 'TL',
          reportsToId: 'mgr',
          archivedAt: null,
        },
      }),
    });
    await onDropAfterJoining(tx, move());
    expect(raw.user.findMany.mock.calls[0]?.[0].where.id).toEqual({
      in: ['rec', 'tl', 'onb'],
    });
  });

  it('skips the manager when the recruiter has none', async () => {
    const { tx, raw } = fakeTx({
      submission: submission({ owner: { id: 'boss', reportsToId: null } }),
    });
    await onDropAfterJoining(tx, move());
    expect(raw.user.findMany.mock.calls[0]?.[0].where.id).toEqual({
      in: ['boss', 'mgr'],
    });
  });

  it("tells a vendor candidate's mapped recruiter and their manager too", async () => {
    const { tx, raw } = fakeTx({
      submission: submission({ mapped: { id: 'vrec', reportsToId: 'vtl' } }),
    });
    await onDropAfterJoining(tx, move());
    expect(raw.user.findMany.mock.calls[0]?.[0].where.id).toEqual({
      in: ['rec', 'tl', 'vrec', 'vtl', 'mgr'],
    });
  });

  it('a vendor with no mapped recruiter adds nobody', async () => {
    const { tx, raw } = fakeTx({ submission: submission({ mapped: null }) });
    await onDropAfterJoining(tx, move());
    expect(raw.user.findMany.mock.calls[0]?.[0].where.id).toEqual({
      in: ['rec', 'tl', 'mgr'],
    });
  });

  it('leaves the mover out, and writes nothing when the mover is the only one', async () => {
    const { tx, raw } = fakeTx({
      submission: submission({ owner: { id: 'mgr', reportsToId: null } }),
    });
    await onDropAfterJoining(tx, move({ changedById: 'mgr' }));
    expect(raw.user.findMany).not.toHaveBeenCalled();
    expect(notices()).toHaveLength(0);
  });

  it('writes no row for archived people (the read drops them)', async () => {
    const { tx } = fakeTx({ recipients: [] });
    await onDropAfterJoining(tx, move());
    expect(notices()[0]?.[1]).toEqual([]);
  });

  it('a failed notice is logged and rolled back to its savepoint; the case and the drop stand', async () => {
    vi.mocked(createNotifications).mockRejectedValueOnce(new Error('boom'));
    const { tx, sql } = fakeTx();
    const outcome = await onDropAfterJoining(tx, move());
    expect(outcome?.status).toBe('OPENED');
    expect(sql).toEqual([
      'SAVEPOINT drop_case',
      'RELEASE SAVEPOINT drop_case',
      'SAVEPOINT drop_notice',
      'ROLLBACK TO SAVEPOINT drop_notice',
    ]);
  });

  it('a failed recipient read is swallowed the same way', async () => {
    const { tx, raw } = fakeTx();
    raw.submission.findUniqueOrThrow.mockRejectedValueOnce(new Error('gone'));
    await expect(onDropAfterJoining(tx, move())).resolves.toMatchObject({
      status: 'OPENED',
    });
    expect(notices()).toHaveLength(0);
  });
});

describe('drop notice helpers', () => {
  it('words the drop with and without a known day, and the case deadline', () => {
    expect(droppedMessage('Tina', 'Deepa', 'Acme', '2026-11-20')).toBe(
      'Tina recorded that Deepa dropped after joining Acme on 20 Nov 2026.',
    );
    expect(droppedMessage('Tina', 'Deepa', 'Acme', null)).toBe(
      'Tina recorded that Deepa dropped after joining Acme.',
    );
    expect(caseOpenedMessage('Tina', 'Deepa', 'Acme', null, '2026-12-31')).toBe(
      'Tina recorded that Deepa dropped after joining Acme. The drop is inside the replacement period, so a replacement case is open until 31 Dec 2026.',
    );
  });

  it('lists each person once and never the mover', () => {
    expect(
      dropRecipientIds({
        owner: { id: 'rec', reportsToId: 'tl' },
        mappedRecruiter: { id: 'rec', reportsToId: 'tl' },
        onboardingOwnerId: 'tl',
        moverId: 'x',
      }),
    ).toEqual(['rec', 'tl']);
    expect(
      dropRecipientIds({
        owner: { id: 'rec', reportsToId: 'tl' },
        mappedRecruiter: null,
        onboardingOwnerId: 'mgr',
        moverId: 'tl',
      }),
    ).toEqual(['rec', 'mgr']);
  });
});
