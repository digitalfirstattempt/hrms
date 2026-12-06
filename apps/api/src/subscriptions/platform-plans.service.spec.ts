import { describe, expect, it, vi } from 'vitest';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { PLATFORM_AGENCY_ID, SUBSCRIPTION_TRIAL_PLAN_CODE } from '@fa/shared';
import { Prisma } from '../generated/prisma/client.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { PlatformPlansService } from './platform-plans.service.js';

const OPERATOR = {
  id: 'u1',
  role: 'BOSS' as const,
  agencyId: PLATFORM_AGENCY_ID,
  platformAdmin: true,
};
const NOT_OPERATORS = [
  ['an Owner of another agency', { ...OPERATOR, agencyId: 'a2' }],
  [
    'a platform Owner without the admin flag',
    { ...OPERATOR, platformAdmin: false },
  ],
  ['a platform Manager', { ...OPERATOR, role: 'MANAGER' as const }],
] as const;
const NOT_PLATFORM = 'Only the platform owner can do this.';

const PLAN = {
  id: 'p1',
  code: 'PRO',
  name: 'Pro',
  description: 'For teams',
  monthlyPaise: 100,
  yearlyPaise: 1000,
  sortOrder: 2,
  active: true,
  maxSeats: 10 as number | null,
  maxBranches: null as number | null,
  maxStorageMb: null as number | null,
  maxAiCalls: null as number | null,
  maxApiCalls: null as number | null,
};

function make() {
  const tx = {
    $queryRaw: vi.fn().mockResolvedValue([]),
    subscriptionPlan: {
      aggregate: vi.fn().mockResolvedValue({ _max: { sortOrder: 4 } }),
      create: vi.fn(),
      findUnique: vi.fn(),
      update: vi.fn(),
    },
    subscriptionPlanChange: { create: vi.fn().mockResolvedValue({}) },
  };
  const prisma = {
    subscriptionPlan: {
      findMany: vi.fn().mockResolvedValue([]),
      count: vi.fn().mockResolvedValue(0),
    },
    subscriptionPlanChange: {
      findMany: vi.fn().mockResolvedValue([]),
      count: vi.fn().mockResolvedValue(0),
    },
    $transaction: vi.fn(async (arg: unknown) =>
      Array.isArray(arg)
        ? Promise.all(arg)
        : (arg as (t: typeof tx) => Promise<unknown>)(tx),
    ),
  };
  return {
    service: new PlatformPlansService(prisma as unknown as PrismaService),
    prisma,
    tx,
  };
}

const CREATE = {
  code: 'PRO',
  name: 'Pro',
  description: 'For teams',
  monthlyPaise: 100,
  yearlyPaise: 1000,
};

describe('PlatformPlansService roles', () => {
  it.each(NOT_OPERATORS)(
    'refuses %s on every method before any query',
    async (_n, caller) => {
      const { service, prisma, tx } = make();
      const page = { page: 1, pageSize: 20 };
      const calls = [
        () => service.list(caller, page),
        () => service.create(caller, CREATE),
        () => service.update(caller, 'p1', { name: 'X' }),
        () => service.changes(caller, page),
      ];
      for (const call of calls) {
        const failure = await call().catch((e) => e);
        expect(failure).toBeInstanceOf(ForbiddenException);
        expect(failure.message).toBe(NOT_PLATFORM);
      }
      expect(prisma.$transaction).not.toHaveBeenCalled();
      expect(tx.subscriptionPlan.aggregate).not.toHaveBeenCalled();
    },
  );
});

describe('PlatformPlansService.list', () => {
  it('pages the whole catalogue by sortOrder then id', async () => {
    const { service, prisma } = make();
    prisma.subscriptionPlan.findMany.mockResolvedValue([PLAN]);
    prisma.subscriptionPlan.count.mockResolvedValue(25);
    const out = await service.list(OPERATOR, { page: 2, pageSize: 20 });
    expect(prisma.subscriptionPlan.findMany).toHaveBeenCalledWith({
      select: expect.objectContaining({ maxApiCalls: true, active: true }),
      orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
      skip: 20,
      take: 20,
    });
    expect(prisma.subscriptionPlan.count).toHaveBeenCalledWith();
    expect(out).toEqual({ items: [PLAN], total: 25, page: 2, pageSize: 20 });
  });

  it('answers no items and the real total past the last page', async () => {
    const { service, prisma } = make();
    prisma.subscriptionPlan.count.mockResolvedValue(7);
    const out = await service.list(OPERATOR, { page: 9, pageSize: 20 });
    expect(out).toEqual({ items: [], total: 7, page: 9, pageSize: 20 });
  });
});

describe('PlatformPlansService.create', () => {
  it('takes the next sortOrder after the highest one', async () => {
    const { service, tx } = make();
    tx.subscriptionPlan.create.mockResolvedValue(PLAN);
    await service.create(OPERATOR, CREATE);
    expect(tx.subscriptionPlan.create.mock.calls[0][0].data.sortOrder).toBe(5);
  });

  it('starts at 1 when there is no plan yet', async () => {
    const { service, tx } = make();
    tx.subscriptionPlan.aggregate.mockResolvedValue({
      _max: { sortOrder: null },
    });
    tx.subscriptionPlan.create.mockResolvedValue(PLAN);
    await service.create(OPERATOR, CREATE);
    expect(tx.subscriptionPlan.create.mock.calls[0][0].data.sortOrder).toBe(1);
  });

  it('keeps an explicit sortOrder of 0 and skips the aggregate', async () => {
    const { service, tx } = make();
    tx.subscriptionPlan.create.mockResolvedValue(PLAN);
    await service.create(OPERATOR, { ...CREATE, sortOrder: 0 });
    expect(tx.subscriptionPlan.create.mock.calls[0][0].data.sortOrder).toBe(0);
    expect(tx.subscriptionPlan.aggregate).not.toHaveBeenCalled();
  });

  it('defaults active to true and the limits to null', async () => {
    const { service, tx } = make();
    tx.subscriptionPlan.create.mockResolvedValue(PLAN);
    await service.create(OPERATOR, CREATE);
    expect(tx.subscriptionPlan.create.mock.calls[0][0].data).toEqual({
      ...CREATE,
      sortOrder: 5,
      active: true,
      maxSeats: null,
      maxBranches: null,
      maxStorageMb: null,
      maxAiCalls: null,
      maxApiCalls: null,
    });
  });

  it('keeps explicit false and 0 values', async () => {
    const { service, tx } = make();
    tx.subscriptionPlan.create.mockResolvedValue(PLAN);
    await service.create(OPERATOR, {
      ...CREATE,
      active: false,
      maxSeats: 0,
      maxApiCalls: 500,
    });
    const data = tx.subscriptionPlan.create.mock.calls[0][0].data;
    expect(data.active).toBe(false);
    expect(data.maxSeats).toBe(0);
    expect(data.maxApiCalls).toBe(500);
  });

  it('writes a CREATED change row in the same transaction', async () => {
    const { service, tx } = make();
    tx.subscriptionPlan.create.mockResolvedValue(PLAN);
    const out = await service.create(OPERATOR, CREATE);
    expect(out).toBe(PLAN);
    expect(tx.subscriptionPlanChange.create).toHaveBeenCalledWith({
      data: {
        planId: 'p1',
        action: 'CREATED',
        fromValue: Prisma.DbNull,
        toValue: PLAN,
        changedById: 'u1',
      },
    });
  });

  it('answers 409 on a unique violation', async () => {
    const { service, prisma } = make();
    prisma.$transaction.mockRejectedValue(
      new Prisma.PrismaClientKnownRequestError('dup', {
        code: 'P2002',
        clientVersion: 'test',
      }),
    );
    const failure = await service.create(OPERATOR, CREATE).catch((e) => e);
    expect(failure).toBeInstanceOf(ConflictException);
    expect(failure.message).toBe(
      'A plan with this code or order already exists.',
    );
  });

  it('rethrows any other error unchanged', async () => {
    const { service, prisma } = make();
    const boom = new Error('db down');
    prisma.$transaction.mockRejectedValue(boom);
    await expect(service.create(OPERATOR, CREATE)).rejects.toBe(boom);
  });

  it('does not map another Prisma code to 409', async () => {
    const { service, prisma } = make();
    const other = new Prisma.PrismaClientKnownRequestError('fk', {
      code: 'P2003',
      clientVersion: 'test',
    });
    prisma.$transaction.mockRejectedValue(other);
    await expect(service.create(OPERATOR, CREATE)).rejects.toBe(other);
  });
});

describe('PlatformPlansService.update', () => {
  const before = (over: Partial<typeof PLAN> = {}) => ({ ...PLAN, ...over });
  const run = (
    dto: Parameters<PlatformPlansService['update']>[2],
    stored: ReturnType<typeof before> | null = before(),
  ) => {
    const ctx = make();
    ctx.tx.subscriptionPlan.findUnique.mockResolvedValue(stored);
    ctx.tx.subscriptionPlan.update.mockResolvedValue(PLAN);
    return { ...ctx, result: ctx.service.update(OPERATOR, 'p1', dto) };
  };

  it('locks the plan row first and reads it by id', async () => {
    const { tx, result } = run({ monthlyPaise: 200 });
    await result;
    const sql = tx.$queryRaw.mock.calls[0];
    expect(sql[0].join('?')).toContain('FOR UPDATE');
    expect(sql[1]).toBe('p1');
    expect(tx.subscriptionPlan.findUnique).toHaveBeenCalledWith({
      where: { id: 'p1' },
      select: expect.anything(),
    });
  });

  it('answers 404 for an unknown plan', async () => {
    const { tx, result } = run({ name: 'X' }, null);
    const failure = await result.catch((e) => e);
    expect(failure).toBeInstanceOf(NotFoundException);
    expect(failure.message).toBe('Plan not found.');
    expect(tx.subscriptionPlan.update).not.toHaveBeenCalled();
  });

  it('writes only the changed fields and logs from and to', async () => {
    const { tx, result } = run({ monthlyPaise: 200, name: 'Pro' });
    await result;
    expect(tx.subscriptionPlan.update).toHaveBeenCalledWith({
      where: { id: 'p1' },
      data: { monthlyPaise: 200 },
      select: expect.anything(),
    });
    expect(tx.subscriptionPlanChange.create).toHaveBeenCalledWith({
      data: {
        planId: 'p1',
        action: 'UPDATED',
        fromValue: { monthlyPaise: 100 },
        toValue: { monthlyPaise: 200 },
        changedById: 'u1',
      },
    });
  });

  it('returns the updated plan', async () => {
    const { result } = run({ yearlyPaise: 5 });
    expect(await result).toBe(PLAN);
  });

  it('answers 400 when no field is sent', async () => {
    const { tx, result } = run({});
    const failure = await result.catch((e) => e);
    expect(failure).toBeInstanceOf(BadRequestException);
    expect(failure.message).toBe('Nothing was changed.');
    expect(tx.subscriptionPlan.update).not.toHaveBeenCalled();
    expect(tx.subscriptionPlanChange.create).not.toHaveBeenCalled();
  });

  it('answers 400 when every sent value equals the stored one', async () => {
    const { tx, result } = run({
      name: 'Pro',
      monthlyPaise: 100,
      maxSeats: 10,
    });
    await expect(result).rejects.toThrow('Nothing was changed.');
    expect(tx.subscriptionPlan.update).not.toHaveBeenCalled();
  });

  it('refuses a blank name', async () => {
    const { tx, result } = run({ name: null as unknown as string });
    const failure = await result.catch((e) => e);
    expect(failure).toBeInstanceOf(BadRequestException);
    expect(failure.message).toBe('Enter the plan name.');
    expect(tx.subscriptionPlan.update).not.toHaveBeenCalled();
  });

  it('refuses a blank description', async () => {
    const { result } = run({ description: null as unknown as string });
    await expect(result).rejects.toThrow('Enter the plan description.');
  });

  it('lets a limit be cleared with null', async () => {
    const { tx, result } = run({ maxSeats: null });
    await result;
    expect(tx.subscriptionPlan.update.mock.calls[0][0].data).toEqual({
      maxSeats: null,
    });
    expect(
      tx.subscriptionPlanChange.create.mock.calls[0][0].data,
    ).toMatchObject({
      fromValue: { maxSeats: 10 },
      toValue: { maxSeats: null },
    });
  });

  it('lets a limit be set where there was none, including 0', async () => {
    const { tx, result } = run({ maxBranches: 0 });
    await result;
    expect(tx.subscriptionPlan.update.mock.calls[0][0].data).toEqual({
      maxBranches: 0,
    });
  });

  it('refuses to switch off the trial plan', async () => {
    const { tx, result } = run(
      { active: false },
      before({ code: SUBSCRIPTION_TRIAL_PLAN_CODE }),
    );
    const failure = await result.catch((e) => e);
    expect(failure).toBeInstanceOf(ConflictException);
    expect(failure.message).toBe(
      'New agencies start their trial on this plan, so it cannot be switched off.',
    );
    expect(tx.subscriptionPlan.update).not.toHaveBeenCalled();
    expect(tx.subscriptionPlanChange.create).not.toHaveBeenCalled();
  });

  it('answers "nothing changed" when the trial plan is already off and stays off', async () => {
    const { result } = run(
      { active: false },
      before({ code: SUBSCRIPTION_TRIAL_PLAN_CODE, active: false }),
    );
    await expect(result).rejects.toThrow('Nothing was changed.');
  });

  it('lets the trial plan be switched on or edited', async () => {
    const { tx, result } = run(
      { active: true, name: 'Growth+' },
      before({ code: SUBSCRIPTION_TRIAL_PLAN_CODE, active: false }),
    );
    await result;
    expect(tx.subscriptionPlan.update.mock.calls[0][0].data).toEqual({
      active: true,
      name: 'Growth+',
    });
  });

  it('lets another plan be switched off', async () => {
    const { tx, result } = run({ active: false });
    await result;
    expect(tx.subscriptionPlan.update.mock.calls[0][0].data).toEqual({
      active: false,
    });
  });

  it('never writes the code or the sortOrder', async () => {
    const { tx, result } = run({
      monthlyPaise: 150,
      code: 'HACK',
      sortOrder: 99,
    } as never);
    await result;
    const data = tx.subscriptionPlan.update.mock.calls[0][0].data;
    expect(data).toEqual({ monthlyPaise: 150 });
    expect(data).not.toHaveProperty('code');
    expect(data).not.toHaveProperty('sortOrder');
  });
});

describe('PlatformPlansService.changes', () => {
  const at = new Date('2026-12-01T00:00:00.000Z');
  const rows = [
    {
      id: 'c1',
      planId: 'p1',
      action: 'UPDATED',
      fromValue: { monthlyPaise: 1 },
      toValue: { monthlyPaise: 2 },
      createdAt: at,
      plan: { code: 'PRO' },
      changedBy: { id: 'u1', name: 'Deepa' },
    },
  ];

  it('filters by plan and maps the code, person and date', async () => {
    const { service, prisma } = make();
    prisma.subscriptionPlanChange.findMany.mockResolvedValue(rows);
    prisma.subscriptionPlanChange.count.mockResolvedValue(3);
    const out = await service.changes(
      OPERATOR,
      { page: 1, pageSize: 10 },
      'p1',
    );
    expect(prisma.subscriptionPlanChange.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { planId: 'p1' },
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        skip: 0,
        take: 10,
      }),
    );
    expect(prisma.subscriptionPlanChange.count).toHaveBeenCalledWith({
      where: { planId: 'p1' },
    });
    expect(out).toEqual({
      items: [
        {
          id: 'c1',
          planId: 'p1',
          planCode: 'PRO',
          action: 'UPDATED',
          fromValue: { monthlyPaise: 1 },
          toValue: { monthlyPaise: 2 },
          changedBy: { id: 'u1', name: 'Deepa' },
          createdAt: at.toISOString(),
        },
      ],
      total: 3,
      page: 1,
      pageSize: 10,
    });
  });

  it('lists every plan with an empty filter when no plan is given', async () => {
    const { service, prisma } = make();
    await service.changes(OPERATOR, { page: 3, pageSize: 5 });
    expect(
      prisma.subscriptionPlanChange.findMany.mock.calls[0][0].where,
    ).toEqual({});
    expect(
      prisma.subscriptionPlanChange.findMany.mock.calls[0][0],
    ).toMatchObject({ skip: 10, take: 5 });
    expect(prisma.subscriptionPlanChange.count).toHaveBeenCalledWith({
      where: {},
    });
  });

  it('keeps a null person and a null old value', async () => {
    const { service, prisma } = make();
    prisma.subscriptionPlanChange.findMany.mockResolvedValue([
      { ...rows[0], fromValue: null, changedBy: null },
    ]);
    const out = await service.changes(OPERATOR, { page: 1, pageSize: 10 });
    expect(out.items[0].fromValue).toBeNull();
    expect(out.items[0].changedBy).toBeNull();
  });
});
