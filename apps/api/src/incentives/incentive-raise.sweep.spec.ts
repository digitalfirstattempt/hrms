import { UnprocessableEntityException } from '@nestjs/common';
import { vi } from 'vitest';
import type { FeeRevisionsService } from '../clients/fee-revisions.service.js';
import { JOINED_JOINING } from '../common/joined-joining.js';
import type { Prisma } from '../generated/prisma/client.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import {
  INCENTIVE_LINE_NAME,
  PAYABLE_INCENTIVES_MAX,
  PAYSLIP_VOIDED_NOTE,
  payIncentivesOnPayslip,
  payableIncentives,
  releaseIncentivesOfPayslip,
} from './incentive-payroll.js';
import { IncentiveRaiseService } from './incentive-raise.service.js';
import {
  INCENTIVE_CHANGED,
  LEFT_JOINED_REASON,
  lapseIncentives,
} from './incentive-sync.js';

const AGENCY = '00000000-0000-4000-8000-000000000001';
const d = (day: string) => new Date(`${day}T00:00:00Z`);
/** 13 Nov 2026 India. */
const NOW = new Date('2026-11-13T06:00:00Z');

const boss = { id: 'boss', role: 'BOSS', archivedAt: null };
const recruiter = (id = 'rec1', over: object = {}) => ({
  id,
  role: 'RECRUITER',
  archivedAt: null,
  reportsToId: 'tl1',
  reportsTo: { id: 'tl1', role: 'TL', archivedAt: null, reportsToId: 'mgr1' },
  ...over,
});

function ruleRow(over: Record<string, unknown> = {}) {
  return {
    id: 'rule1',
    name: 'Bonus',
    roleScope: 'RECRUITER',
    kind: 'PER_JOINING',
    amountPaise: 150_000,
    basisPoints: null,
    clientId: null,
    agencyId: AGENCY,
    activeFrom: d('2026-01-01'),
    createdBy: boss,
    slabs: [],
    ...over,
  };
}

function joiningRow(
  day: string,
  over: { owner?: object; feePaise?: number | null; clientFee?: number | null; billingDays?: number | null } = {},
  id = `j-${day}`,
) {
  return {
    id,
    joiningDate: d(day),
    submission: {
      owner: over.owner ?? recruiter(),
      requirement: {
        feePaise: over.feePaise ?? null,
        client: {
          id: 'c1',
          feePaise: over.clientFee ?? null,
          billingDays: over.billingDays ?? 0,
        },
      },
    },
  };
}

function build(rules: object[], joinings: object[]) {
  const created = vi.fn().mockResolvedValue([{ id: 'i1' }, { id: 'i2' }]);
  const events = vi.fn().mockResolvedValue({});
  const tx = {
    incentive: { createManyAndReturn: created },
    incentiveEvent: { createMany: events },
  };
  const prisma = {
    incentiveRule: { findMany: vi.fn().mockResolvedValue(rules) },
    joining: { findMany: vi.fn().mockResolvedValue(joinings) },
    $transaction: vi.fn((fn: (t: typeof tx) => unknown) => fn(tx)),
  };
  const revisions = {
    applyInForce: vi.fn().mockResolvedValue(undefined),
  };
  const svc = new IncentiveRaiseService(
    prisma as unknown as PrismaService,
    revisions as unknown as FeeRevisionsService,
  );
  return { svc, prisma, created, events, revisions };
}

const rows = (created: ReturnType<typeof vi.fn>) =>
  (created.mock.calls[0]![0] as { data: Record<string, unknown>[] }).data;

describe('IncentiveRaiseService.raise: which rules run', () => {
  it('reads only live, active rules that started by today (India)', async () => {
    const { svc, prisma } = build([], []);
    await svc.raise(new Date('2026-11-12T20:00:00Z'));
    // 12 Nov 20:00 UTC is already 13 Nov in India
    expect(prisma.incentiveRule.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          archivedAt: null,
          active: true,
          activeFrom: { lte: d('2026-11-13') },
        },
        orderBy: { id: 'asc' },
      }),
    );
  });

  it('returns zero when no rule exists and does not open a transaction', async () => {
    const { svc, prisma } = build([], []);
    await expect(svc.raise(NOW)).resolves.toEqual({ raised: 0, noFee: 0 });
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });
});

describe('IncentiveRaiseService.raise: flat per-joining rule', () => {
  it('raises one pending row per matured joining with the rule rate copied onto it, and a RAISED event per new row', async () => {
    const { svc, created, events } = build(
      [ruleRow()],
      [joiningRow('2026-10-05')],
    );
    const out = await svc.raise(NOW);
    expect(out).toEqual({ raised: 2, noFee: 0 });
    expect(created).toHaveBeenCalledWith({
      data: [
        {
          ruleId: 'rule1',
          recipientId: 'rec1',
          joiningId: 'j-2026-10-05',
          month: d('2026-10-01'),
          ruleName: 'Bonus',
          kind: 'PER_JOINING',
          basisPoints: null,
          ratePaise: 150_000,
          feePaise: null,
          amountPaise: 150_000,
          dueOn: d('2026-10-05'),
        },
      ],
      skipDuplicates: true,
      select: { id: true },
    });
    expect(events).toHaveBeenCalledWith({
      data: [
        { incentiveId: 'i1', kind: 'RAISED', fromStatus: null, toStatus: 'PENDING', byId: null },
        { incentiveId: 'i2', kind: 'RAISED', fromStatus: null, toStatus: 'PENDING', byId: null },
      ],
    });
  });

  it("filters joinings by the rule's agency, client, start month and the not-already-raised guard", async () => {
    const { svc, prisma } = build(
      [ruleRow({ clientId: 'c1' })],
      [],
    );
    await svc.raise(NOW);
    const where = (
      prisma.joining.findMany.mock.calls[0]![0] as { where: { AND: unknown[] } }
    ).where;
    expect(where.AND).toEqual([
      JOINED_JOINING,
      { joiningDate: { gte: d('2026-01-01'), lte: d('2026-11-13') } },
      { submission: { requirement: { client: { agencyId: AGENCY } } } },
      { submission: { requirement: { clientId: 'c1' } } },
      { incentives: { none: { ruleId: 'rule1', status: { not: 'LAPSED' } } } },
    ]);
  });

  it('writes nothing when every joining is skipped', async () => {
    const { svc, prisma } = build([ruleRow()], [joiningRow('2026-10-05', { owner: recruiter('rec1', { archivedAt: d('2026-10-01') }) })]);
    await expect(svc.raise(NOW)).resolves.toEqual({ raised: 0, noFee: 0 });
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('waits for the client billing days: due on the 13th is raised, due on the 14th is not', async () => {
    const { svc, created } = build(
      [ruleRow()],
      [
        joiningRow('2026-10-14', { billingDays: 30 }, 'due-13th'),
        joiningRow('2026-10-15', { billingDays: 30 }, 'due-14th'),
      ],
    );
    await svc.raise(NOW);
    expect(rows(created).map((r) => r['joiningId'])).toEqual(['due-13th']);
  });

  it('skips a person the rule creator does not cover (a Manager rule, someone outside the chain)', async () => {
    const manager = { id: 'mgr9', role: 'MANAGER', archivedAt: null };
    const { svc, prisma } = build(
      [ruleRow({ createdBy: manager })],
      [joiningRow('2026-10-05')],
    );
    await svc.raise(NOW);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('pays a Team Lead rule to the recruiter team lead', async () => {
    const { svc, created } = build(
      [ruleRow({ roleScope: 'TL' })],
      [joiningRow('2026-10-05')],
    );
    await svc.raise(NOW);
    expect(rows(created)[0]).toMatchObject({ recipientId: 'tl1' });
  });

  it('skips a flat rule that carries no amount', async () => {
    const { svc, prisma } = build(
      [ruleRow({ amountPaise: null })],
      [joiningRow('2026-10-05')],
    );
    await svc.raise(NOW);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });
});

describe('IncentiveRaiseService.raise: percent of fee rule', () => {
  const percent = (over: object = {}) =>
    ruleRow({ kind: 'PERCENT_OF_FEE', amountPaise: null, basisPoints: 1250, ...over });

  it('takes the requirement fee over the client fee and rounds half up to the paisa', async () => {
    const { svc, created, revisions } = build(
      [percent()],
      [joiningRow('2026-10-05', { feePaise: 10_001, clientFee: 5_000_000 })],
    );
    await svc.raise(NOW);
    // 10_001 * 12.5% = 1250.125 -> 1250
    expect(rows(created)[0]).toMatchObject({
      kind: 'PERCENT_OF_FEE',
      basisPoints: 1250,
      ratePaise: null,
      feePaise: 10_001,
      amountPaise: 1250,
    });
    expect(revisions.applyInForce).toHaveBeenCalledWith(
      [{ id: 'c1', feePaise: 5_000_000, billingDays: 0 }],
      '2026-11-13',
    );
  });

  it('rounds a half paisa up', async () => {
    const { svc, created } = build(
      [percent({ basisPoints: 5000 })],
      [joiningRow('2026-10-05', { feePaise: 3 })],
    );
    await svc.raise(NOW);
    expect(rows(created)[0]).toMatchObject({ amountPaise: 2 });
  });

  it('falls back to the client fee when the requirement has none', async () => {
    const { svc, created } = build(
      [percent()],
      [joiningRow('2026-10-05', { clientFee: 8_000_000 })],
    );
    await svc.raise(NOW);
    expect(rows(created)[0]).toMatchObject({ feePaise: 8_000_000, amountPaise: 1_000_000 });
  });

  it('counts a joining with no fee as noFee and raises nothing for it', async () => {
    const { svc, prisma } = build(
      [percent()],
      [joiningRow('2026-10-05')],
    );
    await expect(svc.raise(NOW)).resolves.toEqual({ raised: 0, noFee: 1 });
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('counts a rule with no share as noFee too', async () => {
    const { svc } = build(
      [percent({ basisPoints: null })],
      [joiningRow('2026-10-05', { feePaise: 1000 })],
    );
    await expect(svc.raise(NOW)).resolves.toEqual({ raised: 0, noFee: 1 });
  });

  it('skips a share so small that it rounds to zero', async () => {
    const { svc, prisma } = build(
      [percent({ basisPoints: 1 })],
      [joiningRow('2026-10-05', { feePaise: 1 })],
    );
    await expect(svc.raise(NOW)).resolves.toEqual({ raised: 0, noFee: 0 });
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });
});

describe('IncentiveRaiseService.raise: slab rule', () => {
  const slab = (over: object = {}) =>
    ruleRow({
      kind: 'SLAB',
      amountPaise: null,
      slabs: [
        { fromJoinings: 1, amountPaise: 100_000 },
        { fromJoinings: 3, amountPaise: 200_000 },
      ],
      ...over,
    });

  it('pays the tier rate for every joining of an ended month, once the whole month matured', async () => {
    const { svc, created } = build(
      [slab()],
      [
        joiningRow('2026-10-02', {}, 'a'),
        joiningRow('2026-10-10', {}, 'b'),
        joiningRow('2026-10-20', {}, 'c'),
      ],
    );
    await svc.raise(NOW);
    expect(rows(created)).toEqual([
      {
        ruleId: 'rule1',
        recipientId: 'rec1',
        joiningId: null,
        month: d('2026-10-01'),
        ruleName: 'Bonus',
        kind: 'SLAB',
        ratePaise: 200_000,
        joiningCount: 3,
        amountPaise: 600_000,
        dueOn: d('2026-10-20'),
      },
    ]);
  });

  it('waits when any joining of the month is not yet due (dueOn is the latest one)', async () => {
    const { svc, prisma } = build(
      [slab()],
      [
        joiningRow('2026-10-02', { billingDays: 0 }, 'a'),
        joiningRow('2026-10-31', { billingDays: 30 }, 'b'),
      ],
    );
    await svc.raise(NOW);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('keeps the latest due day when an earlier joining is seen after it', async () => {
    const { svc, created } = build(
      [slab()],
      [
        joiningRow('2026-10-20', {}, 'late'),
        joiningRow('2026-10-02', {}, 'early'),
      ],
    );
    await svc.raise(NOW);
    expect(rows(created)[0]).toMatchObject({ dueOn: d('2026-10-20'), joiningCount: 2 });
  });

  it('groups per person and per month', async () => {
    const { svc, created } = build(
      [slab()],
      [
        joiningRow('2026-10-02', { owner: recruiter('rec1') }, 'a'),
        joiningRow('2026-10-03', { owner: recruiter('rec2') }, 'b'),
        joiningRow('2026-09-03', { owner: recruiter('rec1') }, 'c'),
      ],
    );
    await svc.raise(NOW);
    expect(
      rows(created).map((r) => [r['recipientId'], r['month'], r['joiningCount']]),
    ).toEqual([
      ['rec1', d('2026-10-01'), 1],
      ['rec2', d('2026-10-01'), 1],
      ['rec1', d('2026-09-01'), 1],
    ]);
  });

  it('pays nothing below the first tier', async () => {
    const { svc, prisma } = build(
      [slab({ slabs: [{ fromJoinings: 2, amountPaise: 100_000 }] })],
      [joiningRow('2026-10-02')],
    );
    await svc.raise(NOW);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('skips a month whose total would not fit an Int, and does not raise it', async () => {
    const { svc, prisma } = build(
      [slab({ slabs: [{ fromJoinings: 1, amountPaise: 2_000_000_000 }] })],
      [joiningRow('2026-10-02', {}, 'a'), joiningRow('2026-10-03', {}, 'b')],
    );
    await svc.raise(NOW);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('never reads the current month and starts at most 12 months back', async () => {
    const { svc, prisma } = build([slab({ activeFrom: d('2020-01-01') })], []);
    await svc.raise(NOW);
    expect(prisma.joining.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          AND: expect.arrayContaining([
            { joiningDate: { gte: d('2025-11-01'), lt: d('2026-11-01') } },
          ]),
        },
      }),
    );
  });

  it('starts at the rule start when that is later than the lookback', async () => {
    const { svc, prisma } = build(
      [slab({ activeFrom: d('2026-09-01') })],
      [],
    );
    await svc.raise(NOW);
    expect(prisma.joining.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          AND: expect.arrayContaining([
            { joiningDate: { gte: d('2026-09-01'), lt: d('2026-11-01') } },
          ]),
        },
      }),
    );
  });

  it('reads nothing when the rule starts this month (no ended month yet)', async () => {
    const { svc, prisma } = build([slab({ activeFrom: d('2026-11-01') })], []);
    await expect(svc.raise(NOW)).resolves.toEqual({ raised: 0, noFee: 0 });
    expect(prisma.joining.findMany).not.toHaveBeenCalled();
  });

  it('adds the client filter to a slab read and skips uncovered people', async () => {
    const manager = { id: 'mgr1', role: 'MANAGER', archivedAt: null };
    const { svc, prisma } = build(
      [slab({ clientId: 'c1', createdBy: manager })],
      [
        joiningRow('2026-10-02', { owner: recruiter('rec1') }, 'in-chain'),
        joiningRow('2026-10-03', { owner: recruiter('rec2', { reportsTo: { id: 'tlX', role: 'TL', archivedAt: null, reportsToId: 'other' }, reportsToId: 'tlX' }) }, 'out'),
      ],
    );
    await svc.raise(NOW);
    const where = (
      prisma.joining.findMany.mock.calls[0]![0] as { where: { AND: unknown[] } }
    ).where;
    expect(where.AND).toContainEqual({
      submission: { requirement: { clientId: 'c1' } },
    });
    expect(prisma.$transaction).toHaveBeenCalledOnce();
  });
});

describe('IncentiveRaiseService.raise: insert', () => {
  it('writes no events when every row already existed (skipDuplicates returned none)', async () => {
    const { svc, created, events } = build([ruleRow()], [joiningRow('2026-10-05')]);
    created.mockResolvedValue([]);
    await expect(svc.raise(NOW)).resolves.toEqual({ raised: 0, noFee: 0 });
    expect(events).not.toHaveBeenCalled();
  });

  it('adds the totals of several rules', async () => {
    const { svc } = build(
      [ruleRow({ id: 'a' }), ruleRow({ id: 'b' })],
      [joiningRow('2026-10-05')],
    );
    await expect(svc.raise(NOW)).resolves.toEqual({ raised: 4, noFee: 0 });
  });
});

describe('incentive payroll helpers', () => {
  const db = (rowsOut: object[]) => ({
    incentive: { findMany: vi.fn().mockResolvedValue(rowsOut) },
  });

  it('names the one earning line Incentives', () => {
    expect(INCENTIVE_LINE_NAME).toBe('Incentives');
  });

  it('reads nothing for nobody', async () => {
    const x = db([]);
    await expect(
      payableIncentives(x as never, [], d('2026-12-01')),
    ).resolves.toEqual(new Map());
    expect(x.incentive.findMany).not.toHaveBeenCalled();
  });

  it('sums approved incentives per person, approved before the month end, counting only joinings still at Joined', async () => {
    const x = db([
      { id: 'a', recipientId: 'u1', amountPaise: 100 },
      { id: 'b', recipientId: 'u1', amountPaise: 250 },
      { id: 'c', recipientId: 'u2', amountPaise: 7 },
    ]);
    const out = await payableIncentives(x as never, ['u1', 'u2', 'u3'], d('2026-12-01'));
    expect(out.get('u1')).toEqual({ ids: ['a', 'b'], totalPaise: 350 });
    expect(out.get('u2')).toEqual({ ids: ['c'], totalPaise: 7 });
    expect(out.has('u3')).toBe(false);
    expect(x.incentive.findMany).toHaveBeenCalledWith({
      where: {
        status: 'APPROVED',
        recipientId: { in: ['u1', 'u2', 'u3'] },
        approvedAt: { lt: d('2026-12-01') },
        OR: [{ joiningId: null }, { joining: JOINED_JOINING }],
      },
      select: { id: true, recipientId: true, amountPaise: true },
      orderBy: { id: 'asc' },
      take: PAYABLE_INCENTIVES_MAX + 1,
    });
  });

  it('refuses a run with more approved incentives than the cap with 422', async () => {
    const x = db(
      Array.from({ length: PAYABLE_INCENTIVES_MAX + 1 }, (_, i) => ({
        id: `i${i}`,
        recipientId: 'u1',
        amountPaise: 1,
      })),
    );
    await expect(
      payableIncentives(x as never, ['u1'], d('2026-12-01')),
    ).rejects.toBeInstanceOf(UnprocessableEntityException);
  });

  it('marks incentives paid on the payslip with an event each', async () => {
    const tx = {
      incentive: { updateMany: vi.fn().mockResolvedValue({ count: 2 }) },
      incentiveEvent: { createMany: vi.fn() },
    };
    await payIncentivesOnPayslip(tx as never, 'slip1', ['a', 'b'], 'owner1');
    expect(tx.incentive.updateMany).toHaveBeenCalledWith({
      where: { id: { in: ['a', 'b'] }, status: 'APPROVED' },
      data: { status: 'PAID', paidVia: 'PAYSLIP', payslipId: 'slip1' },
    });
    expect(tx.incentiveEvent.createMany).toHaveBeenCalledWith({
      data: [
        { incentiveId: 'a', kind: 'PAID', fromStatus: 'APPROVED', toStatus: 'PAID', note: 'Paid on the payslip.', byId: 'owner1' },
        { incentiveId: 'b', kind: 'PAID', fromStatus: 'APPROVED', toStatus: 'PAID', note: 'Paid on the payslip.', byId: 'owner1' },
      ],
    });
  });

  it('fails the whole run with 409 when one incentive moved since it was read', async () => {
    const tx = {
      incentive: { updateMany: vi.fn().mockResolvedValue({ count: 1 }) },
      incentiveEvent: { createMany: vi.fn() },
    };
    await expect(
      payIncentivesOnPayslip(tx as never, 'slip1', ['a', 'b'], 'owner1'),
    ).rejects.toThrow(INCENTIVE_CHANGED);
    expect(tx.incentiveEvent.createMany).not.toHaveBeenCalled();
  });

  it('releases what a voided payslip paid back to approved, one REVERSED event each', async () => {
    const tx = {
      incentive: {
        findMany: vi.fn().mockResolvedValue([{ id: 'a' }, { id: 'b' }]),
        updateMany: vi.fn().mockResolvedValue({ count: 2 }),
      },
      incentiveEvent: { createMany: vi.fn() },
    };
    await releaseIncentivesOfPayslip(tx as never, 'slip1', 'owner1');
    expect(tx.incentive.updateMany).toHaveBeenCalledWith({
      where: { payslipId: 'slip1', status: 'PAID' },
      data: { status: 'APPROVED', paidVia: null, payslipId: null },
    });
    expect(tx.incentiveEvent.createMany).toHaveBeenCalledWith({
      data: [
        { incentiveId: 'a', kind: 'REVERSED', fromStatus: 'PAID', toStatus: 'APPROVED', note: PAYSLIP_VOIDED_NOTE, byId: 'owner1' },
        { incentiveId: 'b', kind: 'REVERSED', fromStatus: 'PAID', toStatus: 'APPROVED', note: PAYSLIP_VOIDED_NOTE, byId: 'owner1' },
      ],
    });
  });

  it('does nothing when the voided payslip paid no incentive', async () => {
    const tx = {
      incentive: { findMany: vi.fn().mockResolvedValue([]), updateMany: vi.fn() },
      incentiveEvent: { createMany: vi.fn() },
    };
    await releaseIncentivesOfPayslip(tx as never, 'slip1', 'owner1');
    expect(tx.incentive.updateMany).not.toHaveBeenCalled();
    expect(tx.incentiveEvent.createMany).not.toHaveBeenCalled();
  });
});

describe('lapseIncentives', () => {
  function tx(open: object[], counts: number[] = []) {
    const updateMany = vi.fn();
    for (const c of counts) updateMany.mockResolvedValueOnce({ count: c });
    return {
      incentive: { findMany: vi.fn().mockResolvedValue(open), updateMany },
      incentiveEvent: { create: vi.fn().mockResolvedValue({}) },
    } satisfies Record<string, unknown>;
  }

  it.each([
    ['a move into Joined', 'SELECTED', 'JOINED'],
    ['a move that stays at Joined', 'JOINED', 'JOINED'],
    ['a move that does not start at Joined', 'SELECTED', 'DROPPED'],
  ] as const)('does nothing for %s', async (_n, from, to) => {
    const t = tx([]);
    await lapseIncentives(t as unknown as Prisma.TransactionClient, {
      submissionId: 's1',
      from,
      to,
      userId: 'u1',
    });
    expect(t.incentive.findMany).not.toHaveBeenCalled();
  });

  it('lapses pending and approved incentives of the joining, each from the status it had, with an event', async () => {
    const t = tx(
      [
        { id: 'a', status: 'PENDING' },
        { id: 'b', status: 'APPROVED' },
      ],
      [1, 1],
    );
    await lapseIncentives(t as unknown as Prisma.TransactionClient, {
      submissionId: 's1',
      from: 'JOINED',
      to: 'DROPPED',
      userId: 'u1',
    });
    expect(t.incentive.findMany).toHaveBeenCalledWith({
      where: {
        status: { in: ['PENDING', 'APPROVED'] },
        joining: { submissionId: 's1' },
      },
      select: { id: true, status: true },
    });
    expect(t.incentive.updateMany).toHaveBeenNthCalledWith(2, {
      where: { id: 'b', status: 'APPROVED' },
      data: { status: 'LAPSED', reason: LEFT_JOINED_REASON },
    });
    expect(t.incentiveEvent.create).toHaveBeenCalledWith({
      data: {
        incentiveId: 'b',
        kind: 'LAPSED',
        fromStatus: 'APPROVED',
        toStatus: 'LAPSED',
        note: LEFT_JOINED_REASON,
        byId: 'u1',
      },
      select: { id: true },
    });
  });

  it('leaves alone an incentive that was paid at the same moment (guarded update matches nothing)', async () => {
    const t = tx([{ id: 'a', status: 'APPROVED' }], [0]);
    await lapseIncentives(t as unknown as Prisma.TransactionClient, {
      submissionId: 's1',
      from: 'JOINED',
      to: 'DROPPED',
      userId: 'u1',
    });
    expect(t.incentiveEvent.create).not.toHaveBeenCalled();
  });
});
