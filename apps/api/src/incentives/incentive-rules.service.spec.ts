import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { vi } from 'vitest';
import { clientScope, incentiveRuleScope } from '../common/data-scope.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { CreateIncentiveRuleDto } from './dto/create-incentive-rule.dto.js';
import { IncentiveRulesService } from './incentive-rules.service.js';

const AGENCY = '00000000-0000-4000-8000-000000000001';
const owner = { agencyId: AGENCY, id: 'owner1', role: 'BOSS' as const, reportsToId: null };
const manager = { agencyId: AGENCY, id: 'mgr1', role: 'MANAGER' as const, reportsToId: 'owner1' };
/** 13 Nov 2026 India. */
const NOW = new Date('2026-11-13T06:00:00Z');
const d = (day: string) => new Date(`${day}T00:00:00Z`);

function rule(over: Record<string, unknown> = {}) {
  return {
    id: 'r1',
    name: 'Joining bonus',
    roleScope: 'RECRUITER',
    kind: 'PER_JOINING',
    amountPaise: 150_000,
    basisPoints: null,
    clientId: null,
    client: null,
    activeFrom: d('2026-11-01'),
    active: true,
    createdBy: { id: 'owner1', name: 'Boss' },
    slabs: [] as { fromJoinings: number; amountPaise: number }[],
    updatedAt: new Date('2026-11-12T00:00:00Z'),
    ...over,
  };
}

function build() {
  const tx = {
    $executeRaw: vi.fn().mockResolvedValue(1),
    incentiveRule: {
      count: vi.fn().mockResolvedValue(0),
      create: vi.fn().mockResolvedValue(rule()),
      findFirst: vi.fn().mockResolvedValue(rule()),
      findUniqueOrThrow: vi.fn().mockResolvedValue(rule({ name: 'New name' })),
      update: vi.fn().mockResolvedValue({}),
    },
    incentiveRuleSlab: {
      deleteMany: vi.fn().mockResolvedValue({}),
      createMany: vi.fn().mockResolvedValue({}),
    },
    incentiveRuleChange: { create: vi.fn().mockResolvedValue({}) },
  };
  const prisma = {
    client: { findFirst: vi.fn().mockResolvedValue({ id: 'c1' }) },
    incentiveRule: {
      findMany: vi.fn().mockResolvedValue([]),
      count: vi.fn().mockResolvedValue(0),
    },
    $transaction: vi.fn((arg: unknown) =>
      typeof arg === 'function'
        ? (arg as (t: typeof tx) => unknown)(tx)
        : Promise.all(arg as Promise<unknown>[]),
    ),
  };
  return {
    svc: new IncentiveRulesService(prisma as unknown as PrismaService),
    tx,
    prisma,
  };
}

const flat = {
  name: 'Joining bonus',
  roleScope: 'RECRUITER' as const,
  kind: 'PER_JOINING' as const,
  amountPaise: 150_000,
};
/** A create body as the validated class the controller hands over. */
const body = (over: Partial<CreateIncentiveRuleDto> = {}) =>
  Object.assign(new CreateIncentiveRuleDto(), { ...flat, ...over });

describe('IncentiveRulesService.list', () => {
  it('reads live rules inside the caller scope, newest first, with the editable flag per rule', async () => {
    const { svc, prisma } = build();
    prisma.incentiveRule.findMany.mockResolvedValue([
      rule(),
      rule({ id: 'r2', createdBy: { id: 'mgr1', name: 'M' } }),
    ]);
    prisma.incentiveRule.count.mockResolvedValue(2);
    const page = await svc.list(manager, { page: 1, pageSize: 20 });
    expect(prisma.incentiveRule.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { AND: [incentiveRuleScope(manager), { archivedAt: null }] },
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
      }),
    );
    expect(page.items.map((i) => i.editable)).toEqual([false, true]);
    expect(page.items[0]?.activeFrom).toBe('2026-11-01');
    expect(page.items[0]?.updatedAt).toBe('2026-11-12T00:00:00.000Z');
    expect(page.items[0]).not.toHaveProperty('clientId');
  });

  it('lets the Owner edit every rule', async () => {
    const { svc, prisma } = build();
    prisma.incentiveRule.findMany.mockResolvedValue([
      rule({ createdBy: { id: 'mgr1', name: 'M' } }),
    ]);
    const page = await svc.list(owner, { page: 1, pageSize: 20 });
    expect(page.items[0]?.editable).toBe(true);
  });
});

describe('IncentiveRulesService.create', () => {
  it('refuses a rule whose values do not hold together', async () => {
    const { svc, prisma } = build();
    await expect(
      svc.create(owner, body({ amountPaise: undefined }), NOW),
    ).rejects.toThrow('Enter the amount paid per joining.');
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('refuses a flat rule that also carries tiers', async () => {
    const { svc } = build();
    await expect(
      svc.create(
        owner,
        body({ slabs: [{ fromJoinings: 1, amountPaise: 1 }] }),
        NOW,
      ),
    ).rejects.toThrow('A flat rule has an amount per joining and nothing else.');
  });

  it('refuses a start more than 12 months back and accepts exactly 12', async () => {
    const { svc } = build();
    await expect(
      svc.create(owner, body({ activeFrom: '2025-10' }), NOW),
    ).rejects.toThrow('at most 12 months back');
    await expect(
      svc.create(owner, body({ activeFrom: '2025-11' }), NOW),
    ).resolves.toBeDefined();
  });

  it('measures the lookback across a year boundary', async () => {
    const { svc } = build();
    const jan = new Date('2026-01-10T06:00:00Z');
    await expect(
      svc.create(owner, body({ activeFrom: '2024-12' }), jan),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      svc.create(owner, body({ activeFrom: '2025-01' }), jan),
    ).resolves.toBeDefined();
  });

  it('refuses a client filter outside the caller clients with 400', async () => {
    const { svc, prisma } = build();
    prisma.client.findFirst.mockResolvedValue(null);
    await expect(
      svc.create(manager, body({ clientId: 'c9' }), NOW),
    ).rejects.toThrow('Choose one of your clients.');
    expect(prisma.client.findFirst).toHaveBeenCalledWith({
      where: {
        AND: [{ id: 'c9' }, clientScope(manager), { archivedAt: null }],
      },
      select: { id: true },
    });
  });

  it('refuses the 51st live rule with 422', async () => {
    const { svc, tx } = build();
    tx.incentiveRule.count.mockResolvedValue(50);
    await expect(svc.create(owner, body(), NOW)).rejects.toBeInstanceOf(
      UnprocessableEntityException,
    );
    expect(tx.incentiveRule.count).toHaveBeenCalledWith({
      where: { agencyId: AGENCY, archivedAt: null },
    });
    expect(tx.incentiveRule.create).not.toHaveBeenCalled();
  });

  it('takes the advisory lock, then writes the rule starting this month and a CREATED audit row', async () => {
    const { svc, tx } = build();
    await svc.create(manager, body({ clientId: 'c1' }), NOW);
    expect(tx.$executeRaw).toHaveBeenCalledOnce();
    expect(tx.incentiveRule.create).toHaveBeenCalledWith({
      data: {
        agencyId: AGENCY,
        name: 'Joining bonus',
        roleScope: 'RECRUITER',
        kind: 'PER_JOINING',
        amountPaise: 150_000,
        basisPoints: null,
        clientId: 'c1',
        activeFrom: d('2026-11-01'),
        createdById: 'mgr1',
        slabs: { create: [] },
      },
      select: expect.anything(),
    });
    const audit = tx.incentiveRuleChange.create.mock.calls[0]![0] as {
      data: { action: string; toValue: { activeFrom: string; slabs: unknown[] } };
    };
    expect(audit.data).toMatchObject({
      ruleId: 'r1',
      action: 'CREATED',
      agencyId: AGENCY,
      changedById: 'mgr1',
    });
    expect(audit.data.toValue.activeFrom).toBe('2026-11-01');
  });

  it('keeps slab tiers sorted by joinings and stores them with the rule', async () => {
    const { svc, tx } = build();
    await svc.create(
      owner,
      body({
        name: 'Slab',
        kind: 'SLAB',
        amountPaise: undefined,
        slabs: [
          { fromJoinings: 5, amountPaise: 300_000 },
          { fromJoinings: 1, amountPaise: 100_000 },
        ],
        activeFrom: '2026-09',
      }),
      NOW,
    );
    expect(tx.incentiveRule.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          amountPaise: null,
          basisPoints: null,
          activeFrom: d('2026-09-01'),
          slabs: {
            create: [
              { fromJoinings: 1, amountPaise: 100_000 },
              { fromJoinings: 5, amountPaise: 300_000 },
            ],
          },
        }),
      }),
    );
  });
});

describe('IncentiveRulesService.update', () => {
  it('answers 404 for a rule outside the scope or archived', async () => {
    const { svc, tx } = build();
    tx.incentiveRule.findFirst.mockResolvedValue(null);
    await expect(
      svc.update(owner, 'r1', { name: 'x' }),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(tx.incentiveRule.findFirst).toHaveBeenCalledWith({
      where: {
        AND: [{ id: 'r1' }, incentiveRuleScope(owner), { archivedAt: null }],
      },
      select: expect.anything(),
    });
  });

  it("refuses a Manager editing a rule the Owner made with 403, and lets them edit their own", async () => {
    const { svc, tx } = build();
    await expect(
      svc.update(manager, 'r1', { name: 'x' }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    tx.incentiveRule.findFirst.mockResolvedValue(
      rule({ createdBy: { id: 'mgr1', name: 'M' } }),
    );
    await expect(
      svc.update(manager, 'r1', { name: 'x' }),
    ).resolves.toBeDefined();
  });

  it('checks a new client filter against the caller clients before opening the transaction', async () => {
    const { svc, prisma } = build();
    prisma.client.findFirst.mockResolvedValue(null);
    await expect(
      svc.update(manager, 'r1', { clientId: 'c9' }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('does not check a client when clearing the filter with null', async () => {
    const { svc, prisma, tx } = build();
    tx.incentiveRule.findFirst.mockResolvedValue(rule({ clientId: 'c1' }));
    await svc.update(owner, 'r1', { clientId: null });
    expect(prisma.client.findFirst).not.toHaveBeenCalled();
    expect(tx.incentiveRule.update).toHaveBeenCalledWith({
      where: { id: 'r1' },
      data: expect.objectContaining({ clientId: null }),
      select: { id: true },
    });
  });

  it('refuses an edit that makes the values inconsistent', async () => {
    const { svc } = build();
    await expect(
      svc.update(owner, 'r1', { basisPoints: 500 }),
    ).rejects.toThrow('A flat rule has an amount per joining and nothing else.');
  });

  it('writes nothing for an edit that changes nothing and returns the current rule', async () => {
    const { svc, tx } = build();
    const out = await svc.update(owner, 'r1', {
      name: 'Joining bonus',
      amountPaise: 150_000,
      active: true,
    });
    expect(tx.incentiveRule.update).not.toHaveBeenCalled();
    expect(tx.incentiveRuleChange.create).not.toHaveBeenCalled();
    expect(out.name).toBe('Joining bonus');
  });

  it('updates the changed fields, leaves tiers alone, and audits from and to', async () => {
    const { svc, tx } = build();
    const out = await svc.update(owner, 'r1', {
      name: 'New name',
      amountPaise: 200_000,
      active: false,
    });
    expect(tx.incentiveRule.update).toHaveBeenCalledWith({
      where: { id: 'r1' },
      data: {
        name: 'New name',
        amountPaise: 200_000,
        basisPoints: null,
        clientId: null,
        active: false,
      },
      select: { id: true },
    });
    expect(tx.incentiveRuleSlab.deleteMany).not.toHaveBeenCalled();
    const audit = tx.incentiveRuleChange.create.mock.calls[0]![0] as {
      data: {
        action: string;
        fromValue: { name: string; amountPaise: number };
        toValue: { name: string; amountPaise: number; active: boolean };
      };
    };
    expect(audit.data.action).toBe('UPDATED');
    expect(audit.data.fromValue).toMatchObject({
      name: 'Joining bonus',
      amountPaise: 150_000,
    });
    expect(audit.data.toValue).toMatchObject({
      name: 'New name',
      amountPaise: 200_000,
      active: false,
    });
    expect(out.name).toBe('New name');
  });

  it('replaces the tiers of a slab rule, sorted, when new ones are sent', async () => {
    const { svc, tx } = build();
    tx.incentiveRule.findFirst.mockResolvedValue(
      rule({
        kind: 'SLAB',
        amountPaise: null,
        slabs: [{ fromJoinings: 1, amountPaise: 100_000 }],
      }),
    );
    await svc.update(owner, 'r1', {
      slabs: [
        { fromJoinings: 4, amountPaise: 250_000 },
        { fromJoinings: 2, amountPaise: 150_000 },
      ],
    });
    expect(tx.incentiveRuleSlab.deleteMany).toHaveBeenCalledWith({
      where: { ruleId: 'r1' },
    });
    expect(tx.incentiveRuleSlab.createMany).toHaveBeenCalledWith({
      data: [
        { fromJoinings: 2, amountPaise: 150_000, ruleId: 'r1' },
        { fromJoinings: 4, amountPaise: 250_000, ruleId: 'r1' },
      ],
    });
  });

  it('keeps stored values when the body leaves a field out, and takes a percent change', async () => {
    const { svc, tx } = build();
    tx.incentiveRule.findFirst.mockResolvedValue(
      rule({ kind: 'PERCENT_OF_FEE', amountPaise: null, basisPoints: 500 }),
    );
    await svc.update(owner, 'r1', { basisPoints: 750 });
    expect(tx.incentiveRule.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ basisPoints: 750, amountPaise: null }),
      }),
    );
  });
});

describe('IncentiveRulesService.archive', () => {
  it('archives the rule and audits it with its values both sides', async () => {
    const { svc, tx } = build();
    await svc.archive(owner, 'r1');
    expect(tx.incentiveRule.update).toHaveBeenCalledWith({
      where: { id: 'r1' },
      data: { archivedAt: expect.any(Date) },
      select: { id: true },
    });
    const audit = tx.incentiveRuleChange.create.mock.calls[0]![0] as {
      data: { action: string; fromValue: unknown; toValue: unknown };
    };
    expect(audit.data.action).toBe('ARCHIVED');
    expect(audit.data.fromValue).toEqual(audit.data.toValue);
  });

  it("refuses a Manager archiving the Owner's rule", async () => {
    const { svc, tx } = build();
    await expect(svc.archive(manager, 'r1')).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(tx.incentiveRule.update).not.toHaveBeenCalled();
  });

  it('answers 404 for an unknown or already archived rule', async () => {
    const { svc, tx } = build();
    tx.incentiveRule.findFirst.mockResolvedValue(null);
    await expect(svc.archive(owner, 'r1')).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });
});
