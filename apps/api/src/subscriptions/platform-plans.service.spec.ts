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
  id: 'op-1',
  role: 'BOSS' as const,
  agencyId: PLATFORM_AGENCY_ID,
  platformAdmin: true,
};
const NOT_OPERATOR = { ...OPERATOR, platformAdmin: false };

function plan(over: Record<string, unknown> = {}) {
  return {
    id: 'p1',
    code: 'PRO',
    name: 'Pro',
    description: 'For teams',
    monthlyPaise: 300_000,
    yearlyPaise: 3_000_000,
    sortOrder: 2,
    active: true,
    maxSeats: 10,
    maxBranches: null,
    maxStorageMb: null,
    maxAiCalls: null,
    maxApiCalls: null,
    ...over,
  };
}

function setup() {
  const db = {
    $queryRaw: vi.fn().mockResolvedValue([]),
    $transaction: vi.fn(),
    subscriptionPlan: {
      findMany: vi.fn(),
      count: vi.fn(),
      aggregate: vi.fn(),
      create: vi.fn(),
      findUnique: vi.fn(),
      update: vi.fn(),
    },
    subscriptionPlanChange: {
      create: vi.fn(),
      findMany: vi.fn(),
      count: vi.fn(),
    },
  };
  db.$transaction.mockImplementation(
    async (arg: ((tx: typeof db) => unknown) | Promise<unknown>[]) =>
      typeof arg === 'function' ? arg(db) : Promise.all(arg),
  );
  return {
    db,
    service: new PlatformPlansService(db as unknown as PrismaService),
  };
}

describe('PlatformPlansService platform gate', () => {
  it.each([
    [
      'list',
      (s: PlatformPlansService) =>
        s.list(NOT_OPERATOR, { page: 1, pageSize: 10 }),
    ],
    [
      'create',
      (s: PlatformPlansService) => s.create(NOT_OPERATOR, {} as never),
    ],
    [
      'update',
      (s: PlatformPlansService) => s.update(NOT_OPERATOR, 'p1', {} as never),
    ],
    [
      'changes',
      (s: PlatformPlansService) =>
        s.changes(NOT_OPERATOR, { page: 1, pageSize: 10 }),
    ],
  ])('%s is 403 before any query', async (_n, call) => {
    const { db, service } = setup();
    await expect(call(service)).rejects.toThrow(ForbiddenException);
    expect(db.$transaction).not.toHaveBeenCalled();
  });
});

describe('PlatformPlansService.list', () => {
  it('pages the catalogue', async () => {
    const { db, service } = setup();
    db.subscriptionPlan.findMany.mockResolvedValue([plan()]);
    db.subscriptionPlan.count.mockResolvedValue(1);
    const out = await service.list(OPERATOR, { page: 1, pageSize: 10 });
    expect(out).toMatchObject({ total: 1, page: 1, pageSize: 10 });
    expect(out.items).toHaveLength(1);
  });
});

describe('PlatformPlansService.create', () => {
  const dto = {
    code: 'PRO',
    name: 'Pro',
    description: 'd',
    monthlyPaise: 300_000,
    yearlyPaise: 3_000_000,
  } as never;

  it('puts a new plan after the last one, active, with no limits, and logs it', async () => {
    const { db, service } = setup();
    db.subscriptionPlan.aggregate.mockResolvedValue({ _max: { sortOrder: 4 } });
    db.subscriptionPlan.create.mockResolvedValue(plan({ sortOrder: 5 }));
    await service.create(OPERATOR, dto);
    expect(db.subscriptionPlan.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          sortOrder: 5,
          active: true,
          maxSeats: null,
          maxApiCalls: null,
        }),
      }),
    );
    expect(db.subscriptionPlanChange.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ action: 'CREATED', changedById: 'op-1' }),
    });
  });

  it('starts the order at 1 for an empty catalogue and keeps a given order and active flag', async () => {
    const empty = setup();
    empty.db.subscriptionPlan.aggregate.mockResolvedValue({
      _max: { sortOrder: null },
    });
    empty.db.subscriptionPlan.create.mockResolvedValue(plan());
    await empty.service.create(OPERATOR, dto);
    expect(
      (
        empty.db.subscriptionPlan.create.mock.calls[0]![0] as {
          data: { sortOrder: number };
        }
      ).data.sortOrder,
    ).toBe(1);

    const given = setup();
    given.db.subscriptionPlan.create.mockResolvedValue(plan());
    await given.service.create(OPERATOR, {
      code: 'X',
      sortOrder: 9,
      active: false,
      maxSeats: 3,
    } as never);
    expect(given.db.subscriptionPlan.aggregate).not.toHaveBeenCalled();
    expect(given.db.subscriptionPlan.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          sortOrder: 9,
          active: false,
          maxSeats: 3,
        }),
      }),
    );
  });

  it('answers a duplicate code or order with one sentence and rethrows anything else', async () => {
    const dup = setup();
    dup.db.subscriptionPlan.aggregate.mockResolvedValue({
      _max: { sortOrder: 1 },
    });
    dup.db.subscriptionPlan.create.mockRejectedValue(
      new Prisma.PrismaClientKnownRequestError('x', {
        code: 'P2002',
        clientVersion: 't',
      }),
    );
    await expect(dup.service.create(OPERATOR, dto)).rejects.toThrow(
      ConflictException,
    );

    const other = setup();
    other.db.subscriptionPlan.aggregate.mockResolvedValue({
      _max: { sortOrder: 1 },
    });
    other.db.subscriptionPlan.create.mockRejectedValue(new TypeError('boom'));
    await expect(other.service.create(OPERATOR, dto)).rejects.toThrow(
      TypeError,
    );
  });
});

describe('PlatformPlansService.update', () => {
  it('is 404 for an unknown plan', async () => {
    const { db, service } = setup();
    db.subscriptionPlan.findUnique.mockResolvedValue(null);
    await expect(
      service.update(OPERATOR, 'x', { name: 'N' } as never),
    ).rejects.toThrow(NotFoundException);
  });

  it('refuses an edit that changes nothing', async () => {
    const { db, service } = setup();
    db.subscriptionPlan.findUnique.mockResolvedValue(plan());
    await expect(
      service.update(OPERATOR, 'p1', {
        name: 'Pro',
        description: undefined,
      } as never),
    ).rejects.toThrow(/Nothing was changed/);
  });

  it('refuses to blank the name or description', async () => {
    const { db, service } = setup();
    db.subscriptionPlan.findUnique.mockResolvedValue(plan());
    await expect(
      service.update(OPERATOR, 'p1', { name: null } as never),
    ).rejects.toThrow(BadRequestException);
    await expect(
      service.update(OPERATOR, 'p1', { description: null } as never),
    ).rejects.toThrow(/plan description/);
  });

  it('never switches off the trial plan', async () => {
    const { db, service } = setup();
    db.subscriptionPlan.findUnique.mockResolvedValue(
      plan({ code: SUBSCRIPTION_TRIAL_PLAN_CODE }),
    );
    await expect(
      service.update(OPERATOR, 'p1', { active: false } as never),
    ).rejects.toThrow(/cannot be switched off/);
    expect(db.subscriptionPlan.update).not.toHaveBeenCalled();
  });

  it('writes only the changed fields and logs from and to, allowing a limit to be cleared', async () => {
    const { db, service } = setup();
    db.subscriptionPlan.findUnique.mockResolvedValue(plan());
    db.subscriptionPlan.update.mockResolvedValue(
      plan({ monthlyPaise: 350_000, maxSeats: null }),
    );
    await service.update(OPERATOR, 'p1', {
      monthlyPaise: 350_000,
      yearlyPaise: 3_000_000,
      maxSeats: null,
    } as never);
    expect(db.subscriptionPlan.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: { monthlyPaise: 350_000, maxSeats: null },
      }),
    );
    expect(db.subscriptionPlanChange.create).toHaveBeenCalledWith({
      data: {
        planId: 'p1',
        action: 'UPDATED',
        fromValue: { monthlyPaise: 300_000, maxSeats: 10 },
        toValue: { monthlyPaise: 350_000, maxSeats: null },
        changedById: 'op-1',
      },
    });
  });

  it('lets another plan be deactivated', async () => {
    const { db, service } = setup();
    db.subscriptionPlan.findUnique.mockResolvedValue(plan());
    db.subscriptionPlan.update.mockResolvedValue(plan({ active: false }));
    await expect(
      service.update(OPERATOR, 'p1', { active: false } as never),
    ).resolves.toMatchObject({ active: false });
  });
});

describe('PlatformPlansService.changes', () => {
  it('reads one plan history or the whole catalogue history', async () => {
    const { db, service } = setup();
    db.subscriptionPlanChange.findMany.mockResolvedValue([
      {
        id: 'c1',
        planId: 'p1',
        action: 'UPDATED',
        fromValue: { a: 1 },
        toValue: { a: 2 },
        createdAt: new Date('2026-11-13T00:00:00Z'),
        plan: { code: 'PRO' },
        changedBy: { id: 'op-1', name: 'Op' },
      },
    ]);
    db.subscriptionPlanChange.count.mockResolvedValue(1);
    const one = await service.changes(
      OPERATOR,
      { page: 1, pageSize: 10 },
      'p1',
    );
    expect(db.subscriptionPlanChange.count).toHaveBeenCalledWith({
      where: { planId: 'p1' },
    });
    expect(one.items[0]).toMatchObject({
      planCode: 'PRO',
      createdAt: '2026-11-13T00:00:00.000Z',
    });
    await service.changes(OPERATOR, { page: 1, pageSize: 10 });
    expect(db.subscriptionPlanChange.count).toHaveBeenLastCalledWith({
      where: {},
    });
  });
});
