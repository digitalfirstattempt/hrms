import { NotFoundException } from '@nestjs/common';
import { vi } from 'vitest';
import {
  requirementScope,
  submissionScope,
} from '../common/data-scope.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { applyFilledRule, JOINED_LIVE } from './filled-rule.js';
import { RequirementPipelineService } from './requirement-pipeline.service.js';
import { VacancyInventoryService } from './vacancy-inventory.service.js';

const AGENCY = '00000000-0000-4000-8000-000000000001';
const owner = { agencyId: AGENCY, id: 'owner1', role: 'BOSS' as const, reportsToId: null };
const recruiter = { agencyId: AGENCY, id: 'rec1', role: 'RECRUITER' as const, reportsToId: 'tl1' };
const manager = { agencyId: AGENCY, id: 'mgr1', role: 'MANAGER' as const, reportsToId: null };
const d = (day: string) => new Date(`${day}T00:00:00Z`);

describe('RequirementPipelineService', () => {
  function subRow(id: string, over: Record<string, unknown> = {}) {
    return {
      id,
      stage: 'SELECTED',
      createdAt: new Date('2026-10-01T00:00:00Z'),
      updatedAt: new Date('2026-10-05T00:00:00Z'),
      candidate: { id: 'c1', code: 7, name: 'Deepa', currentCompany: 'Acme' },
      owner: { id: 'rec1', name: 'Rec' },
      interviews: [
        { id: 'i1', round: 1, scheduledAt: new Date('2026-10-03T05:00:00Z'), status: 'COMPLETED' },
      ],
      joining: null as { id: string; joiningDate: Date } | null,
      stageChanges: [] as { createdAt: Date }[],
      ...over,
    };
  }

  function build(rows: object[] = [subRow('s1')]) {
    const tx = {
      requirement: { findFirst: vi.fn().mockResolvedValue({ id: 'req1' }) },
      submission: {
        findMany: vi.fn().mockResolvedValue(rows),
        count: vi.fn().mockResolvedValue(rows.length),
        groupBy: vi.fn().mockResolvedValue([
          { stage: 'SELECTED', _count: { _all: 2 } },
          { stage: 'JOINED', _count: { _all: 1 } },
        ]),
      },
      submissionStageChange: {
        groupBy: vi.fn().mockResolvedValue([
          { submissionId: 's1', _max: { createdAt: new Date('2026-10-04T05:00:00Z') } },
        ]),
      },
      invoiceLine: { findMany: vi.fn().mockResolvedValue([]) },
    };
    const prisma = {
      $transaction: vi.fn((fn: (t: typeof tx) => unknown) => fn(tx)),
    };
    return { svc: new RequirementPipelineService(prisma as unknown as PrismaService), tx };
  }

  const q = { page: 1, pageSize: 20 };

  it('answers 404 for a requirement outside the scope', async () => {
    const { svc, tx } = build();
    tx.requirement.findFirst.mockResolvedValue(null);
    await expect(svc.pipeline(recruiter, 'req1', q)).rejects.toBeInstanceOf(NotFoundException);
    expect(tx.requirement.findFirst).toHaveBeenCalledWith({
      where: { AND: [{ id: 'req1' }, requirementScope(recruiter)] },
      select: { id: true },
    });
    expect(tx.submission.findMany).not.toHaveBeenCalled();
  });

  it('reads the live candidates of the job inside the submission scope and counts every stage ignoring the filter', async () => {
    const { svc, tx } = build();
    const page = await svc.pipeline(recruiter, 'req1', { ...q, stage: 'SELECTED' });
    const base = {
      AND: [
        { requirementId: 'req1' },
        submissionScope(recruiter),
        { archivedAt: null, candidate: { archivedAt: null } },
      ],
    };
    expect(tx.submission.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { AND: [base, { stage: 'SELECTED' }] },
        orderBy: [{ stage: 'asc' }, { updatedAt: 'desc' }, { id: 'desc' }],
      }),
    );
    expect(tx.submission.groupBy).toHaveBeenCalledWith(
      expect.objectContaining({ where: base }),
    );
    expect(page.stages.find((s) => s.stage === 'SELECTED')?.total).toBe(2);
    expect(page.stages.find((s) => s.stage === 'JOINED')?.total).toBe(1);
    expect(page.stages.find((s) => s.stage === 'INTERESTED')?.total).toBe(0);
    expect(page.stages).toHaveLength(8);
  });

  it('filters by nothing but the base when no stage is given', async () => {
    const { svc, tx } = build();
    await svc.pipeline(recruiter, 'req1', q);
    const where = (tx.submission.findMany.mock.calls[0]![0] as { where: { AND: unknown[] } }).where;
    expect(where.AND).toHaveLength(3);
  });

  it('shows when the candidate entered the stage, the last selection, interviews as ISO and the joining day', async () => {
    const { svc } = build([
      subRow('s1', {
        stageChanges: [{ createdAt: new Date('2026-10-04T05:00:00Z') }],
        joining: { id: 'j1', joiningDate: d('2026-11-01') },
      }),
      subRow('s2'),
    ]);
    const page = await svc.pipeline(recruiter, 'req1', q);
    expect(page.items[0]).toMatchObject({
      stageSince: '2026-10-04T05:00:00.000Z',
      selectedAt: '2026-10-04T05:00:00.000Z',
      joining: { id: 'j1', joiningDate: '2026-11-01' },
    });
    expect(page.items[0]?.interviews[0]?.scheduledAt).toBe('2026-10-03T05:00:00.000Z');
    // no stage change logged: falls back to when the submission was created; never selected: null
    expect(page.items[1]).toMatchObject({
      stageSince: '2026-10-01T00:00:00.000Z',
      selectedAt: null,
      joining: null,
    });
    expect(page.items[0]).not.toHaveProperty('stageChanges');
  });

  it('leaves billing out for a role that may not see it', async () => {
    const { svc, tx } = build();
    const page = await svc.pipeline(recruiter, 'req1', q);
    expect(tx.invoiceLine.findMany).not.toHaveBeenCalled();
    expect(page.items[0]).not.toHaveProperty('billing');
  });

  it('adds the invoice line in force for an Owner, from a selection line or a joining line, and null for none', async () => {
    const { svc, tx } = build([subRow('s1'), subRow('s2'), subRow('s3'), subRow('s4')]);
    tx.invoiceLine.findMany.mockResolvedValue([
      { feePaise: 100, submissionId: 's1', joining: null, invoice: { id: 'inv1', number: 'FA/26-27/0001' } },
      { feePaise: 200, submissionId: null, joining: { submissionId: 's2' }, invoice: { id: 'inv2', number: 'FA/26-27/0002' } },
      // a line with neither link is ignored
      { feePaise: 300, submissionId: null, joining: null, invoice: { id: 'inv3', number: 'X' } },
    ]);
    const page = await svc.pipeline(owner, 'req1', q);
    expect(page.items.map((i) => i.billing)).toEqual([
      { invoiceId: 'inv1', number: 'FA/26-27/0001', feePaise: 100 },
      { invoiceId: 'inv2', number: 'FA/26-27/0002', feePaise: 200 },
      null,
      null,
    ]);
    expect(tx.invoiceLine.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          archivedAt: null,
          OR: [
            { submissionId: { in: ['s1', 's2', 's3', 's4'] } },
            { joining: { submissionId: { in: ['s1', 's2', 's3', 's4'] } } },
          ],
        },
      }),
    );
  });
});

describe('VacancyInventoryService', () => {
  function build(chunks: object[][], clients: object[] = []) {
    const findMany = vi.fn();
    for (const c of chunks) findMany.mockResolvedValueOnce(c);
    findMany.mockResolvedValue([]);
    const tx = {
      requirement: { findMany },
      client: { findMany: vi.fn().mockResolvedValue(clients) },
    };
    const prisma = {
      $transaction: vi.fn((fn: (t: typeof tx) => unknown) => fn(tx)),
    };
    return { svc: new VacancyInventoryService(prisma as unknown as PrismaService), tx };
  }
  const job = (id: string, clientId: string, status: string, openings: number, joined: number) => ({
    id,
    clientId,
    status,
    openings,
    _count: { submissions: joined },
  });
  const q = { page: 1, pageSize: 20 };

  it('reads live requirements in scope, narrowed by client and client name', async () => {
    const { svc, tx } = build([[]]);
    await svc.inventory(manager, { ...q, clientId: 'c1', q: 'acm' });
    const args = tx.requirement.findMany.mock.calls[0]![0] as {
      where: { AND: unknown[] };
      take: number;
      select: { _count: unknown };
    };
    expect(args.where.AND).toEqual([
      requirementScope(manager),
      { archivedAt: null },
      { clientId: 'c1' },
      { client: { name: { contains: 'acm', mode: 'insensitive' } } },
    ]);
    expect(args.take).toBe(500);
    expect(args.select._count).toEqual({ select: { submissions: { where: JOINED_LIVE } } });
  });

  it('sums openings by state in total and per client, filled capped at the openings', async () => {
    const { svc } = build(
      [
        [
          job('r1', 'c1', 'OPEN', 5, 2),
          job('r2', 'c1', 'ON_HOLD', 3, 0),
          job('r3', 'c2', 'CLOSED', 4, 6),
          job('r4', 'c2', 'CLOSED', 2, 0),
        ],
      ],
      [
        { id: 'c1', code: 1, name: 'Acme' },
        { id: 'c2', code: 2, name: 'Beta' },
      ],
    );
    const page = await svc.inventory(owner, q);
    expect(page.totals).toEqual({
      jobs: 4,
      openings: 14,
      open: 3,
      filled: 6,
      onHold: 3,
      cancelled: 2,
    });
    expect(page.items.map((i) => [i.client.name, i.jobs, i.openings, i.open, i.filled, i.onHold, i.cancelled])).toEqual([
      ['Acme', 2, 8, 3, 2, 3, 0],
      ['Beta', 2, 6, 0, 4, 0, 2],
    ]);
    expect(page.total).toBe(2);
  });

  it('continues in keyset chunks until a short chunk, using the last id as the cursor', async () => {
    const full = Array.from({ length: 500 }, (_, i) => job(`r${String(i).padStart(4, '0')}`, 'c1', 'OPEN', 1, 0));
    const { svc, tx } = build([full, [job('r9999', 'c1', 'OPEN', 1, 0)]], [
      { id: 'c1', code: 1, name: 'Acme' },
    ]);
    const page = await svc.inventory(owner, q);
    expect(page.totals.jobs).toBe(501);
    expect(tx.requirement.findMany).toHaveBeenCalledTimes(2);
    expect(tx.requirement.findMany.mock.calls[1]![0]).toMatchObject({
      cursor: { id: 'r0499' },
      skip: 1,
    });
  });

  it('pages the client rows after sorting by name and keeps totals over every client', async () => {
    const { svc, tx } = build(
      [[job('r1', 'c1', 'OPEN', 1, 0), job('r2', 'c2', 'OPEN', 1, 0), job('r3', 'c3', 'OPEN', 1, 0)]],
      [
        { id: 'c1', code: 1, name: 'A' },
        { id: 'c2', code: 2, name: 'B' },
        { id: 'c3', code: 3, name: 'C' },
      ],
    );
    const page = await svc.inventory(owner, { page: 2, pageSize: 2 });
    expect(page.items.map((i) => i.client.name)).toEqual(['C']);
    expect(page.total).toBe(3);
    expect(page.totals.jobs).toBe(3);
    expect(tx.client.findMany).toHaveBeenCalledWith({
      where: { id: { in: ['c1', 'c2', 'c3'] } },
      select: { id: true, code: true, name: true },
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
    });
  });

  it('shows zero totals when the caller sees no requirement', async () => {
    const { svc } = build([[]]);
    const page = await svc.inventory(owner, q);
    expect(page.items).toEqual([]);
    expect(page.totals.jobs).toBe(0);
  });
});

describe('applyFilledRule', () => {
  const row = (over: Record<string, unknown> = {}) => ({
    title: 'Java Dev',
    status: 'OPEN',
    openings: 2,
    priority: 'HIGH',
    feePaise: 100_000,
    filledRule: 'CLOSE',
    autoReopen: false,
    autoStatusAt: null as Date | null,
    createdById: 'creator1',
    client: { name: 'Acme', managerId: 'mgr1', agencyId: AGENCY },
    assignments: [{ userId: 'rec1' }, { userId: 'actor1' }],
    ...over,
  });

  function build(requirement: object, joined: number, locked = true) {
    const tx = {
      $queryRaw: vi.fn().mockResolvedValue(locked ? [{ id: 'req1' }] : []),
      requirement: {
        findUniqueOrThrow: vi.fn().mockResolvedValue(requirement),
        update: vi.fn().mockResolvedValue({}),
      },
      submission: { count: vi.fn().mockResolvedValue(joined) },
      requirementChange: { create: vi.fn().mockResolvedValue({}) },
      user: {
        findMany: vi.fn().mockResolvedValue([
          { id: 'creator1', mutedNotificationKinds: [] },
          { id: 'mgr1', mutedNotificationKinds: [] },
          { id: 'rec1', mutedNotificationKinds: [] },
        ]),
      },
      notification: { createMany: vi.fn().mockResolvedValue({ count: 3 }) },
    };
    return tx;
  }

  it('does nothing for an archived or missing requirement', async () => {
    const tx = build(row(), 2, false);
    await expect(applyFilledRule(tx as never, 'req1', 'actor1', 'JOINED')).resolves.toBe(false);
    expect(tx.requirement.findUniqueOrThrow).not.toHaveBeenCalled();
  });

  it('leaves the status alone when the rule does not want a change', async () => {
    const tx = build(row(), 1);
    await expect(applyFilledRule(tx as never, 'req1', 'actor1', 'JOINED')).resolves.toBe(false);
    expect(tx.requirement.update).not.toHaveBeenCalled();
    expect(tx.submission.count).toHaveBeenCalledWith({
      where: { requirementId: 'req1', ...JOINED_LIVE },
    });
  });

  it('closes a filled job, logs the change by the actor and tells everyone on the job except the actor', async () => {
    const tx = build(row(), 2);
    await expect(applyFilledRule(tx as never, 'req1', 'actor1', 'JOINED')).resolves.toBe(true);
    expect(tx.requirement.update).toHaveBeenCalledWith({
      where: { id: 'req1' },
      data: { status: 'CLOSED', autoStatusAt: expect.any(Date) },
    });
    expect(tx.requirementChange.create).toHaveBeenCalledWith({
      data: {
        requirementId: 'req1',
        fromStatus: 'OPEN',
        toStatus: 'CLOSED',
        fromOpenings: 2,
        toOpenings: 2,
        fromPriority: 'HIGH',
        toPriority: 'HIGH',
        fromFeePaise: 100_000,
        toFeePaise: 100_000,
        changedById: 'actor1',
      },
    });
    expect(tx.user.findMany).toHaveBeenCalledWith({
      where: {
        archivedAt: null,
        agencyId: AGENCY,
        id: { in: ['creator1', 'mgr1', 'rec1'] },
      },
      select: { id: true },
    });
    const sent = (tx.notification.createMany.mock.calls[0]![0] as {
      data: { userId: string; kind: string; message: string }[];
    }).data;
    expect(sent.map((s) => s.userId)).toEqual(['creator1', 'mgr1', 'rec1']);
    expect(sent[0]).toMatchObject({
      kind: 'REQUIREMENT_AUTO_STATUS',
      message: 'Java Dev at Acme is now closed: all 2 openings are filled.',
    });
  });

  it('puts a filled job on hold when the rule says hold', async () => {
    const tx = build(row({ filledRule: 'HOLD' }), 2);
    await applyFilledRule(tx as never, 'req1', 'actor1', 'EDIT');
    expect(tx.requirement.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ status: 'ON_HOLD' }) }),
    );
    expect(
      (tx.notification.createMany.mock.calls[0]![0] as { data: { message: string }[] }).data[0]?.message,
    ).toContain('is now on hold');
  });

  it('reopens a job the rule closed when it is no longer filled, clears the stamp and says how many are filled', async () => {
    const tx = build(
      row({ status: 'CLOSED', autoReopen: true, autoStatusAt: new Date('2026-10-01T00:00:00Z') }),
      1,
    );
    await expect(applyFilledRule(tx as never, 'req1', 'actor1', 'LEFT_JOINED')).resolves.toBe(true);
    expect(tx.requirement.update).toHaveBeenCalledWith({
      where: { id: 'req1' },
      data: { status: 'OPEN', autoStatusAt: null },
    });
    expect(
      (tx.notification.createMany.mock.calls[0]![0] as { data: { message: string }[] }).data[0]?.message,
    ).toBe('Java Dev at Acme is open again: 1 of 2 openings are filled.');
  });
});
