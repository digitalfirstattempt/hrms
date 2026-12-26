import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { OnboardingPerson } from '../clients/onboarding-owner.js';
import { createNotifications } from '../common/create-notifications.js';
import { LIVE_SUBMISSION } from '../common/live-submission.js';
import { Prisma } from '../generated/prisma/client.js';
import {
  applyDropIncentiveRule,
  DROP_DAY_OUTSIDE_NOTE,
  holdDroppedIncentives,
  recutDropRuleIncentives,
  releaseIncentiveHold,
} from '../incentives/incentive-sync.js';
import { presetDropLiability } from '../vendor-payouts/payout-drop-rule.js';
import {
  DROP_DAY_CORRECTED_NOTE,
  DROP_RULE_FULL_PAYOUT_NOTE,
  holdDroppedPayout,
  rejectDropRuleLiabilities,
  releaseDropHold,
} from '../vendor-payouts/payout-sync.js';
import {
  applyDropPayoutRule,
  caseOpenedMessage,
  droppedMessage,
  inSavepoint,
  dropRecipientIds,
  onDropAfterJoining,
  type DropAfterJoining,
} from './drop-after-joining.js';

vi.mock('../common/create-notifications.js', () => ({
  createNotifications: vi.fn().mockResolvedValue(1),
}));
// The appliers have their own specs (payout-drop-rule.spec.ts, incentive-sync.spec.ts); here only the wiring (T-2367).
vi.mock('../vendor-payouts/payout-drop-rule.js', () => ({
  presetDropLiability: vi.fn().mockResolvedValue({ status: 'NONE' }),
}));
vi.mock('../incentives/incentive-sync.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../incentives/incentive-sync.js')>()),
  applyDropIncentiveRule: vi
    .fn()
    .mockResolvedValue({ lapsed: 0, reduced: 0, released: 0 }),
  holdDroppedIncentives: vi.fn().mockResolvedValue(0),
  recutDropRuleIncentives: vi
    .fn()
    .mockResolvedValue({ lapsed: 0, reduced: 0, released: 0 }),
  releaseIncentiveHold: vi.fn().mockResolvedValue(0),
  undoDropRuleCuts: vi.fn().mockResolvedValue(undefined),
}));
// The hold, release and rejection writers have their own specs (payout-sync.spec.ts); here only the wiring.
vi.mock('../vendor-payouts/payout-sync.js', async (importOriginal) => ({
  ...(await importOriginal<
    typeof import('../vendor-payouts/payout-sync.js')
  >()),
  holdDroppedPayout: vi.fn().mockResolvedValue(null),
  releaseDropHold: vi.fn().mockResolvedValue(0),
  rejectDropRuleLiabilities: vi.fn().mockResolvedValue(0),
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
      _count: { stageChanges: 1 },
      stageChanges: [{ createdAt: NOW }],
    },
    ...over,
  };
}

type Person = {
  id: string;
  reportsToId: string | null;
  /** The role of the person above; a Team Lead unless said. */
  aboveRole?: string;
};

/** A recruiter as the notice reads them, with who is above them. */
const person = ({ id, reportsToId, aboveRole = 'TL' }: Person) => ({
  id,
  reportsToId,
  reportsTo: reportsToId ? { id: reportsToId, role: aboveRole } : null,
});

function submission(
  over: {
    owner?: Person;
    mapped?: Person | null;
    onboardingOwner?: OnboardingPerson | null;
    vendorId?: string | null;
    team?: string[];
    covering?: string[];
    droppedOn?: Date | null;
  } = {},
) {
  return {
    owner: person(over.owner ?? { id: 'rec', reportsToId: 'tl' }),
    joining: {
      droppedOn:
        over.droppedOn === undefined ? day('2026-11-20') : over.droppedOn,
    },
    candidate: {
      name: 'Deepa',
      vendorId: over.vendorId ?? (over.mapped === undefined ? null : 'v1'),
      vendor:
        over.mapped === undefined
          ? null
          : { recruiter: over.mapped === null ? null : person(over.mapped) },
    },
    requirement: {
      assignments: (over.team ?? []).map((userId) => ({ userId })),
      covers: (over.covering ?? []).map((toUserId) => ({ toUserId })),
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
    /** The case still `OPEN` for the joining (the hold's case); defaults to `existing`. */
    openCase?: { id: string } | null;
    create?: ReturnType<typeof vi.fn>;
    submission?: ReturnType<typeof submission>;
    recipients?: { id: string }[];
    accounts?: { id: string }[];
    lastDropFrom?: string | null;
    dropPayoutRule?: 'ZERO' | 'PRO_RATA' | 'FULL';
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
      findUniqueOrThrow: vi.fn().mockResolvedValue({
        submission: {
          requirement: {
            client: {
              dropPayoutRule: over.dropPayoutRule ?? 'PRO_RATA',
              agencyId: AGENCY,
            },
          },
        },
      }),
    },
    replacementCase: {
      findFirst: vi
        .fn()
        .mockImplementation(async (args: { where: { status: unknown } }) => {
          const existing = over.existing === undefined ? null : over.existing;
          return args.where.status === 'OPEN'
            ? over.openCase === undefined
              ? existing
              : over.openCase
            : existing;
        }),
      create: over.create ?? vi.fn().mockResolvedValue({ id: 'case1' }),
      updateMany: vi.fn().mockResolvedValue({
        count: over.openCase === null ? 0 : 1,
      }),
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
      // The Accounts audience read binds `AND`; the line's recipient read binds `archivedAt` and `agencyId`.
      findMany: vi
        .fn()
        .mockImplementation(async (args: { where: object }) =>
          'AND' in args.where
            ? (over.accounts ?? [])
            : (over.recipients ?? [{ id: 'rec' }, { id: 'tl' }, { id: 'mgr' }]),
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

/** The reads of the line's recipients, in call order: those that are not the Accounts audience read. */
const recipientReads = (raw: ReturnType<typeof fakeTx>['raw']) =>
  raw.user.findMany.mock.calls.filter((c) => !('AND' in c[0].where));

beforeEach(() => {
  vi.mocked(createNotifications).mockClear();
  vi.mocked(createNotifications).mockResolvedValue(1);
  vi.mocked(presetDropLiability).mockReset();
  vi.mocked(presetDropLiability).mockResolvedValue({ status: 'NONE' });
  vi.mocked(applyDropIncentiveRule).mockReset();
  vi.mocked(applyDropIncentiveRule).mockResolvedValue({
    lapsed: 0,
    reduced: 0,
    released: 0,
  });
  for (const fn of [
    holdDroppedPayout,
    holdDroppedIncentives,
    releaseDropHold,
    releaseIncentiveHold,
    rejectDropRuleLiabilities,
    recutDropRuleIncentives,
  ]) {
    vi.mocked(fn).mockClear();
  }
});

describe('onDropAfterJoining: the replacement case (T-2365)', () => {
  it('opens one case for a drop inside the period, deadline today plus the JD days, opened by the mover', async () => {
    const { tx, raw, sql } = fakeTx();
    const outcome = await onDropAfterJoining(tx, move());
    expect(outcome).toEqual({
      status: 'OPENED',
      caseId: 'case1',
      deadlineOn: '2027-02-24',
      placement: {
        joiningId: 'j1',
        joiningDay: '2026-11-01',
        dropDay: '2026-11-20',
        replacementDays: 90,
      },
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
    // The case is kept (released); the drop rule wrote no liability (rolled back); the notice runs in its own savepoint.
    expect(sql).toEqual([
      'SAVEPOINT drop_case',
      'RELEASE SAVEPOINT drop_case',
      'SAVEPOINT drop_payout',
      'ROLLBACK TO SAVEPOINT drop_payout',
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
      joiningId: 'j1',
      // Inside the clause: a drop-day correction never cancels a case for a missing deadline.
      outsideClause: false,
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
    expect(await onDropAfterJoining(tx, move())).toMatchObject({
      status: 'EXISTS',
      placement: { joiningId: 'j1', dropDay: '2026-11-20' },
    });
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
    expect((await onDropAfterJoining(tx, move()))?.status).toBe('EXISTS');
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
    expect(recipientReads(raw)[0]?.[0].where.id).toEqual({
      in: ['rec', 'tl', 'onb'],
    });
  });

  it('skips the manager when the recruiter has none', async () => {
    const { tx, raw } = fakeTx({
      submission: submission({ owner: { id: 'boss', reportsToId: null } }),
    });
    await onDropAfterJoining(tx, move());
    expect(recipientReads(raw)[0]?.[0].where.id).toEqual({
      in: ['boss', 'mgr'],
    });
  });

  it.each([
    ['nobody above is on the job', [], [], ['rec', 'vrec', 'mgr']],
    [
      'both are on the job',
      ['tl', 'vtl'],
      [],
      ['rec', 'tl', 'vrec', 'vtl', 'mgr'],
    ],
    ['only the mapped line is', ['vtl'], [], ['rec', 'vrec', 'vtl', 'mgr']],
    ['one only covers', ['tl', 'vtl'], ['vtl'], ['rec', 'tl', 'vrec', 'mgr']],
  ])(
    "tells a vendor candidate's mapped recruiter too, and a Team Lead above only when put on the job: %s (T-2486a)",
    async (_label, team, covering, told) => {
      const { tx, raw } = fakeTx({
        submission: submission({
          mapped: { id: 'vrec', reportsToId: 'vtl' },
          team,
          covering,
        }),
      });
      await onDropAfterJoining(tx, move());
      expect(recipientReads(raw)[0]?.[0].where.id).toEqual({ in: told });
    },
  );

  it('still tells a Manager above the recruiter of a vendor candidate, and a Team Lead who owns the onboarding (T-2486a)', async () => {
    const { tx, raw } = fakeTx({
      submission: submission({
        owner: { id: 'rec', reportsToId: 'mgr2', aboveRole: 'MANAGER' },
        mapped: { id: 'vrec', reportsToId: 'onb' },
        onboardingOwner: {
          id: 'onb',
          role: 'TL',
          reportsToId: 'mgr',
          archivedAt: null,
        },
      }),
    });
    await onDropAfterJoining(tx, move());
    expect(recipientReads(raw)[0]?.[0].where.id).toEqual({
      in: ['rec', 'mgr2', 'vrec', 'onb'],
    });
  });

  it('a vendor with no mapped recruiter adds nobody', async () => {
    const { tx, raw } = fakeTx({
      submission: submission({ mapped: null, team: ['tl'] }),
    });
    await onDropAfterJoining(tx, move());
    expect(recipientReads(raw)[0]?.[0].where.id).toEqual({
      in: ['rec', 'tl', 'mgr'],
    });
  });

  it('leaves the mover out, and writes nothing when the mover is the only one', async () => {
    const { tx, raw } = fakeTx({
      submission: submission({ owner: { id: 'mgr', reportsToId: null } }),
    });
    await onDropAfterJoining(tx, move({ changedById: 'mgr' }));
    expect(recipientReads(raw)).toHaveLength(0);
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
      'SAVEPOINT drop_payout',
      'ROLLBACK TO SAVEPOINT drop_payout',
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

describe('onDropAfterJoining: Accounts get the drop notice (T-2435, CH-07)', () => {
  const accountsRead = (raw: ReturnType<typeof fakeTx>['raw']) =>
    raw.user.findMany.mock.calls.find((c) => 'AND' in c[0].where)?.[0];

  it('asks for the active Accounts of the client agency, never the mover, before anything else', async () => {
    const { tx, raw } = fakeTx();
    await onDropAfterJoining(tx, move());
    expect(accountsRead(raw)).toEqual({
      where: {
        AND: [
          { role: 'ACCOUNTS' },
          { agencyId: AGENCY, archivedAt: null, id: { not: 'mover' } },
        ],
      },
      select: { id: true },
      orderBy: { id: 'asc' },
      take: 5001,
    });
  });

  it('tells an Accounts person with CANDIDATE_DROPPED_AFTER_JOINING when no case opened, same text as the line', async () => {
    const { tx } = fakeTx({
      joining: joining({ droppedOn: day('2027-01-31') }),
      accounts: [{ id: 'acc' }],
      recipients: [{ id: 'rec' }, { id: 'acc' }],
    });
    await onDropAfterJoining(tx, move());
    const message =
      'Tina recorded that Deepa dropped after joining Acme on 20 Nov 2026.';
    expect(notices()[0]?.[1]).toEqual([
      { userId: 'rec', kind: 'CANDIDATE_DROPPED_AFTER_JOINING', message },
      { userId: 'acc', kind: 'CANDIDATE_DROPPED_AFTER_JOINING', message },
    ]);
  });

  it('gives Accounts the plain kind, not REPLACEMENT_CASE_OPENED, when a case opened; the line keeps the required kind', async () => {
    const { tx, raw } = fakeTx({
      accounts: [{ id: 'acc' }],
      recipients: [{ id: 'rec' }, { id: 'tl' }, { id: 'mgr' }, { id: 'acc' }],
    });
    await onDropAfterJoining(tx, move());
    expect(recipientReads(raw)[0]?.[0].where.id).toEqual({
      in: ['rec', 'tl', 'mgr', 'acc'],
    });
    const rows = notices()[0]?.[1] ?? [];
    expect(rows.map((r) => [r.userId, r.kind])).toEqual([
      ['rec', 'REPLACEMENT_CASE_OPENED'],
      ['tl', 'REPLACEMENT_CASE_OPENED'],
      ['mgr', 'REPLACEMENT_CASE_OPENED'],
      ['acc', 'CANDIDATE_DROPPED_AFTER_JOINING'],
    ]);
  });

  it('a person on the line who is also Accounts gets one row with the line kind', async () => {
    const { tx } = fakeTx({
      accounts: [{ id: 'mgr' }],
      recipients: [{ id: 'rec' }, { id: 'tl' }, { id: 'mgr' }],
    });
    await onDropAfterJoining(tx, move());
    const rows = notices()[0]?.[1] ?? [];
    expect(rows.filter((r) => r.userId === 'mgr')).toEqual([
      expect.objectContaining({ kind: 'REPLACEMENT_CASE_OPENED' }),
    ]);
    expect(rows).toHaveLength(3);
  });

  it('binds the recipient read to the agency and archivedAt, so another agency or an archived Accounts person gets no row', async () => {
    const { tx, raw } = fakeTx({
      accounts: [{ id: 'acc-other' }, { id: 'acc-archived' }],
      recipients: [{ id: 'rec' }],
    });
    await onDropAfterJoining(tx, move());
    const where = recipientReads(raw)[0]?.[0].where;
    expect(where).toMatchObject({ archivedAt: null, agencyId: AGENCY });
    expect(where.id.in).toEqual(
      expect.arrayContaining(['acc-other', 'acc-archived']),
    );
    expect(notices()[0]?.[1].map((r) => r.userId)).toEqual(['rec']);
  });

  it('Accounts alone is enough to write: no early return when the line is empty', async () => {
    const { tx } = fakeTx({
      submission: submission({ owner: { id: 'mover', reportsToId: null } }),
      accounts: [{ id: 'acc' }],
      recipients: [{ id: 'mgr' }, { id: 'acc' }],
    });
    await onDropAfterJoining(tx, move());
    expect(notices()[0]?.[1].map((r) => r.userId)).toEqual(['mgr', 'acc']);
  });

  it('writes nothing when the mover is the only person and no Accounts exist', async () => {
    const { tx, raw } = fakeTx({
      submission: submission({ owner: { id: 'mgr', reportsToId: null } }),
    });
    await onDropAfterJoining(tx, move({ changedById: 'mgr' }));
    expect(recipientReads(raw)).toHaveLength(0);
    expect(notices()).toHaveLength(0);
  });

  it('a failing audience read is swallowed by the notice savepoint and the drop stands', async () => {
    const { tx, raw, sql } = fakeTx();
    raw.user.findMany.mockRejectedValueOnce(new Error('boom'));
    await expect(onDropAfterJoining(tx, move())).resolves.toMatchObject({
      status: 'OPENED',
    });
    expect(notices()).toHaveLength(0);
    expect(sql.slice(-2)).toEqual([
      'SAVEPOINT drop_notice',
      'ROLLBACK TO SAVEPOINT drop_notice',
    ]);
  });

  it('a DROP_DAY correction that opens no case tells nobody, Accounts included', async () => {
    const { tx, raw } = fakeTx({
      joining: joining({ droppedOn: day('2027-03-01') }),
      accounts: [{ id: 'acc' }],
    });
    await onDropAfterJoining(tx, move({ trigger: 'DROP_DAY' }));
    expect(accountsRead(raw)).toBeUndefined();
    expect(notices()).toHaveLength(0);
  });

  it('a DROP_DAY correction that opens a case tells Accounts too', async () => {
    const { tx } = fakeTx({
      accounts: [{ id: 'acc' }],
      recipients: [{ id: 'rec' }, { id: 'acc' }],
    });
    await onDropAfterJoining(tx, move({ trigger: 'DROP_DAY' }));
    expect(notices()[0]?.[1].map((r) => [r.userId, r.kind])).toEqual([
      ['rec', 'REPLACEMENT_CASE_OPENED'],
      ['acc', 'CANDIDATE_DROPPED_AFTER_JOINING'],
    ]);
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
        accountsIds: [],
        moverId: 'x',
      }),
    ).toEqual(['rec', 'tl']);
    expect(
      dropRecipientIds({
        owner: { id: 'rec', reportsToId: 'tl' },
        mappedRecruiter: null,
        onboardingOwnerId: 'mgr',
        accountsIds: [],
        moverId: 'tl',
      }),
    ).toEqual(['rec', 'mgr']);
  });

  it('adds the Accounts after the line, once each, and never the mover (T-2435)', () => {
    const line = {
      owner: { id: 'rec', reportsToId: 'tl' },
      mappedRecruiter: null,
      onboardingOwnerId: 'mgr',
    };
    expect(
      dropRecipientIds({
        ...line,
        accountsIds: ['acc1', 'rec', 'acc2', 'acc1'],
        moverId: 'x',
      }),
    ).toEqual(['rec', 'tl', 'mgr', 'acc1', 'acc2']);
    expect(
      dropRecipientIds({
        ...line,
        accountsIds: ['acc1', 'acc2'],
        moverId: 'acc2',
      }),
    ).toEqual(['rec', 'tl', 'mgr', 'acc1']);
    expect(
      dropRecipientIds({
        ...line,
        accountsIds: ['acc1'],
        moverId: 'rec',
      }),
    ).toEqual(['tl', 'mgr', 'acc1']);
  });
});

describe('onDropAfterJoining: the client drop payout rule (T-2367)', () => {
  const PLACEMENT = {
    joiningId: 'j1',
    joiningDay: '2026-11-01',
    dropDay: '2026-11-20',
    replacementDays: 90,
  };

  it.each(['ZERO', 'PRO_RATA', 'FULL'] as const)(
    "inside the period applies the client's %s rule to the vendor payout and the incentives, by the mover",
    async (rule) => {
      const { tx, raw } = fakeTx({ dropPayoutRule: rule });
      await onDropAfterJoining(tx, move());
      expect(raw.joining.findUniqueOrThrow.mock.calls[0]?.[0].where).toEqual({
        id: 'j1',
      });
      expect(presetDropLiability).toHaveBeenCalledWith(tx, {
        rule,
        placement: PLACEMENT,
        recordedBy: { id: 'mover', agencyId: AGENCY },
      });
      expect(applyDropIncentiveRule).toHaveBeenCalledWith(tx, {
        rule,
        ...PLACEMENT,
        userId: 'mover',
        earlier: [],
      });
    },
  );

  it('keeps a proposed liability (savepoint released)', async () => {
    vi.mocked(presetDropLiability).mockResolvedValue({
      status: 'PROPOSED',
      liabilityId: 'l1',
    });
    const { tx, sql } = fakeTx();
    await onDropAfterJoining(tx, move());
    expect(sql.slice(2, 4)).toEqual([
      'SAVEPOINT drop_payout',
      'RELEASE SAVEPOINT drop_payout',
    ]);
  });

  it('rolls a skipped liability back to its savepoint and goes on with the incentives', async () => {
    vi.mocked(presetDropLiability).mockResolvedValue({ status: 'SKIPPED' });
    const { tx, sql } = fakeTx();
    await onDropAfterJoining(tx, move());
    expect(sql.slice(2, 4)).toEqual([
      'SAVEPOINT drop_payout',
      'ROLLBACK TO SAVEPOINT drop_payout',
    ]);
    expect(applyDropIncentiveRule).toHaveBeenCalledTimes(1);
  });

  it('any other error of the payout rule fails the drop after rolling its savepoint back', async () => {
    vi.mocked(presetDropLiability).mockRejectedValue(new Error('disk full'));
    const { tx, sql } = fakeTx();
    await expect(onDropAfterJoining(tx, move())).rejects.toThrow('disk full');
    expect(sql.slice(2)).toEqual([
      'SAVEPOINT drop_payout',
      'ROLLBACK TO SAVEPOINT drop_payout',
    ]);
    expect(applyDropIncentiveRule).not.toHaveBeenCalled();
  });

  it('outside the period (no case) nothing changes on the payout or the incentives', async () => {
    const { tx, raw } = fakeTx({
      joining: joining({ droppedOn: day('2027-01-31') }),
    });
    await onDropAfterJoining(tx, move());
    expect(raw.joining.findUniqueOrThrow).not.toHaveBeenCalled();
    expect(presetDropLiability).not.toHaveBeenCalled();
    expect(applyDropIncentiveRule).not.toHaveBeenCalled();
  });

  it('a case already closed (fulfilled) for the joining holds and applies nothing', async () => {
    const { tx } = fakeTx({ existing: { id: 'old' }, openCase: null });
    await onDropAfterJoining(tx, move());
    expect(holdDroppedPayout).not.toHaveBeenCalled();
    expect(holdDroppedIncentives).not.toHaveBeenCalled();
    expect(presetDropLiability).not.toHaveBeenCalled();
    expect(applyDropIncentiveRule).not.toHaveBeenCalled();
  });

  it('a drop again while the earlier case is still open holds and applies the rule again (the return to Joined undid both)', async () => {
    const { tx } = fakeTx({ existing: { id: 'old' } });
    await onDropAfterJoining(tx, move());
    expect(holdDroppedPayout).toHaveBeenCalledWith(tx, 'j1', 'mover', {
      tellVendor: true,
    });
    expect(holdDroppedIncentives).toHaveBeenCalledWith(tx, 'j1', 'mover', []);
    expect(presetDropLiability).toHaveBeenCalledTimes(1);
    expect(applyDropIncentiveRule).toHaveBeenCalledTimes(1);
  });

  it('a corrected drop day that opens the case holds and applies the rule; with no open case it changes nothing', async () => {
    const a = fakeTx();
    await onDropAfterJoining(a.tx, move({ trigger: 'DROP_DAY' }));
    expect(holdDroppedPayout).toHaveBeenCalledTimes(1);
    expect(presetDropLiability).toHaveBeenCalledTimes(1);
    const b = fakeTx({ existing: { id: 'old' }, openCase: null });
    await onDropAfterJoining(b.tx, move({ trigger: 'DROP_DAY' }));
    expect(holdDroppedPayout).toHaveBeenCalledTimes(1);
    expect(presetDropLiability).toHaveBeenCalledTimes(1);
    // An earlier run on this drop is undone first: its case may have been cancelled by hand (T-2546).
    expect(rejectDropRuleLiabilities).toHaveBeenCalledTimes(1);
    expect(
      vi.mocked(rejectDropRuleLiabilities).mock.invocationCallOrder[0],
    ).toBeLessThan(vi.mocked(holdDroppedPayout).mock.invocationCallOrder[0]);
  });

  it('never touches the client fee or an invoice', async () => {
    const { tx, raw } = fakeTx({ dropPayoutRule: 'ZERO' });
    await onDropAfterJoining(tx, move());
    // The fake has no client, invoice or invoice line writer: a call would throw. Only the joining read happens.
    expect(Object.keys(raw)).not.toContain('invoice');
    expect(Object.keys(raw)).not.toContain('client');
    expect(raw.joining.findUniqueOrThrow.mock.calls[0]?.[0].select).toEqual({
      submission: {
        select: {
          requirement: {
            select: {
              client: { select: { dropPayoutRule: true, agencyId: true } },
            },
          },
        },
      },
    });
  });

  it('applyDropPayoutRule returns what each side did', async () => {
    vi.mocked(presetDropLiability).mockResolvedValue({
      status: 'PROPOSED',
      liabilityId: 'l1',
    });
    vi.mocked(applyDropIncentiveRule).mockResolvedValue({
      lapsed: 1,
      reduced: 0,
      released: 0,
    });
    const { tx } = fakeTx({ dropPayoutRule: 'ZERO' });
    expect(await applyDropPayoutRule(tx, PLACEMENT, 'mover')).toEqual({
      payout: { status: 'PROPOSED', liabilityId: 'l1' },
      incentives: { lapsed: 1, reduced: 0, released: 0 },
      payoutReleased: 0,
    });
    // No hold asked for: none written.
    expect(holdDroppedPayout).not.toHaveBeenCalled();
    expect(releaseDropHold).not.toHaveBeenCalled();
  });
});

describe('onDropAfterJoining: the hold follows the case (the payout audit)', () => {
  const PLACEMENT = {
    joiningId: 'j1',
    joiningDay: '2026-11-01',
    dropDay: '2026-11-20',
    replacementDays: 90,
  };

  it.each(['ZERO', 'PRO_RATA'] as const)(
    'a case that opens holds the vendor payout (vendor told) and the incentives before the %s rule',
    async (rule) => {
      const order: string[] = [];
      vi.mocked(holdDroppedPayout).mockImplementationOnce(async () => {
        order.push('hold payout');
        return 'p1';
      });
      vi.mocked(holdDroppedIncentives).mockImplementationOnce(async () => {
        order.push('hold incentives');
        return 1;
      });
      vi.mocked(presetDropLiability).mockImplementationOnce(async () => {
        order.push('rule');
        return { status: 'NONE' };
      });
      const { tx } = fakeTx({ dropPayoutRule: rule });
      await onDropAfterJoining(tx, move());
      expect(holdDroppedPayout).toHaveBeenCalledWith(tx, 'j1', 'mover', {
        tellVendor: true,
      });
      expect(order).toEqual(['hold payout', 'hold incentives', 'rule']);
      expect(releaseDropHold).not.toHaveBeenCalled();
    },
  );

  it('Full lifts the vendor drop hold too, with the Full note, and the vendor hears of neither', async () => {
    vi.mocked(releaseDropHold).mockResolvedValueOnce(1);
    const { tx } = fakeTx({ dropPayoutRule: 'FULL' });
    expect(
      await applyDropPayoutRule(tx, PLACEMENT, 'mover', { hold: true }),
    ).toMatchObject({ payoutReleased: 1 });
    expect(holdDroppedPayout).toHaveBeenCalledWith(tx, 'j1', 'mover', {
      tellVendor: false,
    });
    expect(releaseDropHold).toHaveBeenCalledWith(
      tx,
      { joiningId: 'j1' },
      'mover',
      { note: DROP_RULE_FULL_PAYOUT_NOTE, tellVendor: false },
    );
  });

  it('a drop after the period, where no case can open, holds nothing', async () => {
    const { tx } = fakeTx({
      joining: joining({ droppedOn: day('2027-03-01') }),
    });
    await onDropAfterJoining(tx, move());
    expect(holdDroppedPayout).not.toHaveBeenCalled();
    expect(holdDroppedIncentives).not.toHaveBeenCalled();
  });

  it('a drop on a job with no approved replacement days, where no case can open, holds nothing', async () => {
    const unapproved = joining();
    unapproved.submission.requirement.approvalStatus = 'PENDING';
    const { tx } = fakeTx({ joining: unapproved });
    await onDropAfterJoining(tx, move());
    expect(holdDroppedPayout).not.toHaveBeenCalled();
    expect(holdDroppedIncentives).not.toHaveBeenCalled();
  });

  it('a drop inside the clause with no deadline days (no case) holds nothing either', async () => {
    const j = joining({ rateSnapshotAt: NOW, rateReplacementDays: 90 });
    j.submission.requirement.replacementDays = null as unknown as number;
    j.submission.requirement.client.replacementDeadlineDays =
      null as unknown as number;
    const { tx } = fakeTx({ joining: j });
    expect((await onDropAfterJoining(tx, move()))?.status).toBe('REFUSED');
    expect(holdDroppedPayout).not.toHaveBeenCalled();
  });
});

describe('onDropAfterJoining: a drop-day correction with the case open (the payout audit)', () => {
  it('inside the period works the rule out again on the new day: the waiting liability rejected and proposed again, the cut redone, no new hold', async () => {
    const { tx, sql } = fakeTx({
      existing: { id: 'old' },
      joining: joining({ droppedOn: day('2026-12-10') }),
    });
    const outcome = await onDropAfterJoining(tx, move({ trigger: 'DROP_DAY' }));
    expect(outcome?.status).toBe('EXISTS');
    const placement = {
      joiningId: 'j1',
      joiningDay: '2026-11-01',
      dropDay: '2026-12-10',
      replacementDays: 90,
    };
    expect(rejectDropRuleLiabilities).toHaveBeenCalledWith(
      tx,
      { id: 'j1' },
      'mover',
      DROP_DAY_CORRECTED_NOTE,
    );
    expect(presetDropLiability).toHaveBeenCalledWith(tx, {
      rule: 'PRO_RATA',
      placement,
      recordedBy: { id: 'mover', agencyId: AGENCY },
    });
    expect(recutDropRuleIncentives).toHaveBeenCalledWith(tx, {
      rule: 'PRO_RATA',
      ...placement,
      userId: 'mover',
      earlier: [],
    });
    expect(sql).toContain('SAVEPOINT drop_payout');
    expect(holdDroppedPayout).not.toHaveBeenCalled();
    expect(applyDropIncentiveRule).not.toHaveBeenCalled();
    expect(notices()).toHaveLength(0);
  });

  it('outside the period cancels the open case and lifts the hold and the rule on both sides', async () => {
    const { tx, raw } = fakeTx({
      existing: null,
      openCase: { id: 'old' },
      joining: joining({ droppedOn: day('2027-03-01') }),
    });
    const outcome = await onDropAfterJoining(tx, move({ trigger: 'DROP_DAY' }));
    expect(outcome?.status).toBe('REFUSED');
    expect(raw.replacementCase.updateMany).toHaveBeenCalledWith({
      where: { originalJoiningId: 'j1', status: 'OPEN' },
      data: {
        status: 'CANCELLED',
        note: DROP_DAY_OUTSIDE_NOTE,
        closedById: 'mover',
        closedAt: NOW,
      },
    });
    expect(releaseDropHold).toHaveBeenCalledWith(
      tx,
      { joiningId: 'j1' },
      'mover',
      {
        note: DROP_DAY_OUTSIDE_NOTE,
      },
    );
    expect(releaseIncentiveHold).toHaveBeenCalledWith(
      tx,
      { joiningId: 'j1' },
      'mover',
      DROP_DAY_OUTSIDE_NOTE,
    );
    expect(notices()).toHaveLength(0);
  });

  it('outside the period with no open case lifts nothing', async () => {
    const { tx } = fakeTx({
      openCase: null,
      joining: joining({ droppedOn: day('2027-03-01') }),
    });
    await onDropAfterJoining(tx, move({ trigger: 'DROP_DAY' }));
    expect(releaseDropHold).not.toHaveBeenCalled();
    expect(releaseIncentiveHold).not.toHaveBeenCalled();
  });

  it('a move (not a correction) outside the period never cancels a case', async () => {
    const { tx, raw } = fakeTx({
      openCase: { id: 'old' },
      joining: joining({ droppedOn: day('2027-03-01') }),
    });
    await onDropAfterJoining(tx, move());
    expect(raw.replacementCase.updateMany).not.toHaveBeenCalled();
  });
});

describe('inSavepoint rollback failure', () => {
  it('surfaces the original error when the rollback itself throws', async () => {
    const { tx } = fakeTx();
    (tx.$executeRaw as ReturnType<typeof vi.fn>).mockImplementation(
      async (parts: TemplateStringsArray) => {
        if (parts.join('').startsWith('ROLLBACK')) {
          throw new Error('connection lost');
        }
        return 0;
      },
    );
    await expect(
      inSavepoint(
        tx,
        'drop_payout',
        () => Promise.reject(new Error('original')),
        () => true,
      ),
    ).rejects.toThrow('original');
  });
});
