import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { PLATFORM_AGENCY_ID } from '@fa/shared';
import type { PrismaService } from '../prisma/prisma.service.js';
import { DEFAULT_ACCESS_LENGTHS } from './access-rules.js';
import type { PlatformAccessSettingsService } from './platform-access-settings.service.js';
import { PlatformSubscriptionsService } from './platform-subscriptions.service.js';

const OPERATOR = {
  id: 'op-1',
  role: 'BOSS' as const,
  agencyId: PLATFORM_AGENCY_ID,
  platformAdmin: true,
};
const NOT_OPERATOR = { ...OPERATOR, platformAdmin: false };
const AGENCY = '00000000-0000-4000-8000-0000000000aa';
const NOW = new Date('2026-11-13T06:00:00Z');
const FUTURE = new Date('2026-11-20T00:00:00Z');
const PAST = new Date('2026-09-01T00:00:00Z');

function lockRow(over: Record<string, unknown> = {}) {
  return {
    id: 'sub-1',
    status: 'ACTIVE',
    currentPeriodEnd: FUTURE,
    cancelAtPeriodEnd: false,
    graceUntil: null,
    interval: 'MONTHLY',
    plan: { name: 'Basic' },
    agency: { status: 'ACTIVE' },
    ...over,
  };
}

function setup(row: Record<string, unknown> | null = lockRow()) {
  const db = {
    $queryRaw: vi.fn().mockResolvedValue([]),
    $transaction: vi.fn(),
    agency: { update: vi.fn() },
    agencySubscription: {
      findUnique: vi.fn().mockResolvedValue(row),
      findMany: vi.fn().mockResolvedValue([]),
      count: vi.fn().mockResolvedValue(0),
      update: vi.fn(),
    },
    subscriptionChange: { create: vi.fn() },
  };
  db.$transaction.mockImplementation(
    async (arg: ((tx: typeof db) => unknown) | Promise<unknown>[]) =>
      typeof arg === 'function' ? arg(db) : Promise.all(arg),
  );
  const settings = {
    lengths: vi.fn().mockResolvedValue(DEFAULT_ACCESS_LENGTHS),
  };
  const service = new PlatformSubscriptionsService(
    db as unknown as PrismaService,
    settings as unknown as PlatformAccessSettingsService,
  );
  return { db, settings, service };
}

type Ctx = ReturnType<typeof setup>;

function logged(db: Ctx['db']) {
  return db.subscriptionChange.create.mock.calls[0]![0] as {
    data: {
      action: string;
      fromValue: unknown;
      toValue: Record<string, unknown>;
      changedById: string;
    };
  };
}

describe('PlatformSubscriptionsService platform gate', () => {
  it.each([
    [
      'list',
      (s: PlatformSubscriptionsService) =>
        s.list(NOT_OPERATOR, { page: 1, pageSize: 10 }),
    ],
    [
      'suspend',
      (s: PlatformSubscriptionsService) =>
        s.suspend(NOT_OPERATOR, AGENCY, { reason: 'x' } as never),
    ],
    [
      'reactivate',
      (s: PlatformSubscriptionsService) =>
        s.reactivate(NOT_OPERATOR, AGENCY, {} as never),
    ],
    [
      'extendTrial',
      (s: PlatformSubscriptionsService) =>
        s.extendTrial(NOT_OPERATOR, AGENCY, { days: 3 } as never),
    ],
    [
      'grantComp',
      (s: PlatformSubscriptionsService) =>
        s.grantComp(NOT_OPERATOR, AGENCY, { days: 3, reason: 'r' } as never),
    ],
  ])('%s is 403 before any query', async (_name, call) => {
    const { db, service } = setup();
    await expect(call(service)).rejects.toThrow(ForbiddenException);
    expect(db.$transaction).not.toHaveBeenCalled();
  });
});

describe('PlatformSubscriptionsService.list', () => {
  it('excludes the platform agency, filters by name and reports each access state', async () => {
    const { db, service } = setup();
    db.agencySubscription.findMany.mockResolvedValue([
      {
        agencyId: AGENCY,
        status: 'ACTIVE',
        interval: 'MONTHLY',
        currentPeriodEnd: FUTURE,
        cancelAtPeriodEnd: false,
        graceUntil: null,
        plan: { name: 'Basic' },
        agency: { name: 'Deepa Staffing', status: 'ACTIVE' },
      },
      {
        agencyId: 'a2',
        status: 'ACTIVE',
        interval: 'MONTHLY',
        currentPeriodEnd: FUTURE,
        cancelAtPeriodEnd: false,
        graceUntil: null,
        plan: { name: 'Basic' },
        agency: { name: 'Gone', status: 'SUSPENDED' },
      },
    ]);
    db.agencySubscription.count.mockResolvedValue(2);
    db.$queryRaw.mockResolvedValue([]);
    const page = await service.list(
      OPERATOR,
      { page: 1, pageSize: 10, q: 'dee' },
      NOW,
    );
    const where = (
      db.agencySubscription.findMany.mock.calls[0]![0] as {
        where: { agencyId: { not: string }; agency: unknown };
      }
    ).where;
    expect(where.agencyId).toEqual({ not: PLATFORM_AGENCY_ID });
    expect(where.agency).toBeDefined();
    expect(page.items[0]).toMatchObject({
      access: 'FULL',
      suspendedByPlatform: false,
    });
    expect(page.items[1]).toMatchObject({
      access: 'SUSPENDED',
      suspendedByPlatform: true,
    });
  });

  it('treats an overdue platform invoice as a lapse', async () => {
    const { db, service } = setup();
    db.agencySubscription.findMany.mockResolvedValue([
      {
        agencyId: AGENCY,
        status: 'ACTIVE',
        interval: 'MONTHLY',
        currentPeriodEnd: FUTURE,
        cancelAtPeriodEnd: false,
        graceUntil: null,
        plan: { name: 'Basic' },
        agency: { name: 'Deepa Staffing', status: 'ACTIVE' },
      },
    ]);
    db.agencySubscription.count.mockResolvedValue(1);
    db.$queryRaw.mockResolvedValue([
      { agencyId: AGENCY, dueDate: new Date('2026-11-10T00:00:00Z') },
    ]);
    const page = await service.list(OPERATOR, { page: 1, pageSize: 10 }, NOW);
    expect(page.items[0]!.access).toBe('GRACE');
  });
});

describe('PlatformSubscriptionsService.suspend', () => {
  it('never suspends the platform agency', async () => {
    const { db, service } = setup();
    await expect(
      service.suspend(OPERATOR, PLATFORM_AGENCY_ID, { reason: 'x' } as never),
    ).rejects.toThrow(BadRequestException);
    expect(db.$transaction).not.toHaveBeenCalled();
  });

  it('is 404 for an agency with no subscription', async () => {
    const { service } = setup(null);
    await expect(
      service.suspend(OPERATOR, AGENCY, { reason: 'x' } as never),
    ).rejects.toThrow(NotFoundException);
  });

  it('refuses an agency already suspended', async () => {
    const { db, service } = setup(lockRow({ agency: { status: 'SUSPENDED' } }));
    await expect(
      service.suspend(OPERATOR, AGENCY, { reason: 'x' } as never),
    ).rejects.toThrow(/already suspended/);
    expect(db.agency.update).not.toHaveBeenCalled();
  });

  it('suspends and logs the person and the reason', async () => {
    const { db, service } = setup();
    await service.suspend(OPERATOR, AGENCY, { reason: 'Unpaid' } as never);
    expect(db.agency.update).toHaveBeenCalledWith({
      where: { id: AGENCY },
      data: { status: 'SUSPENDED' },
    });
    const { data } = logged(db);
    expect(data).toMatchObject({ action: 'SUSPENDED', changedById: 'op-1' });
    expect(data.toValue).toMatchObject({ plan: 'Basic', reason: 'Unpaid' });
  });
});

describe('PlatformSubscriptionsService.reactivate', () => {
  it('refuses an agency that has full access', async () => {
    const { service } = setup();
    await expect(
      service.reactivate(OPERATOR, AGENCY, {} as never, NOW),
    ).rejects.toThrow(/full access/);
  });

  it('refuses an agency in grace (it still has access)', async () => {
    const { service } = setup(
      lockRow({
        status: 'EXPIRED',
        currentPeriodEnd: new Date('2026-11-10T00:00:00Z'),
      }),
    );
    await expect(
      service.reactivate(OPERATOR, AGENCY, {} as never, NOW),
    ).rejects.toThrow(/nothing to reactivate/);
  });

  it('lifts a platform suspension and logs the note, without a new grace when the plan is running', async () => {
    const { db, service } = setup(lockRow({ agency: { status: 'SUSPENDED' } }));
    await service.reactivate(
      OPERATOR,
      AGENCY,
      { note: 'Paid by cheque' } as never,
      NOW,
    );
    expect(db.agency.update).toHaveBeenCalledWith({
      where: { id: AGENCY },
      data: { status: 'ACTIVE' },
    });
    expect(db.agencySubscription.update).not.toHaveBeenCalled();
    const { data } = logged(db);
    expect(data.action).toBe('REACTIVATED');
    expect(data.toValue).toMatchObject({ reason: 'Paid by cheque' });
    expect(data.toValue).not.toHaveProperty('graceUntil');
  });

  it('gives a lapsed agency a fresh grace period when it is reactivated', async () => {
    const { db, service } = setup(
      lockRow({ status: 'EXPIRED', currentPeriodEnd: PAST }),
    );
    await service.reactivate(OPERATOR, AGENCY, {} as never, NOW);
    const update = db.agencySubscription.update.mock.calls[0]![0] as {
      data: { graceUntil: Date };
    };
    expect(update.data.graceUntil.getTime()).toBe(
      NOW.getTime() + DEFAULT_ACCESS_LENGTHS.graceDays * 86_400_000,
    );
    expect(db.agency.update).not.toHaveBeenCalled();
    const { data } = logged(db);
    expect(data.toValue).toHaveProperty('graceUntil');
    expect(data.toValue).not.toHaveProperty('reason');
  });
});

describe('PlatformSubscriptionsService.extendTrial and grantComp', () => {
  it('extends only a running trial', async () => {
    const { service } = setup();
    await expect(
      service.extendTrial(OPERATOR, AGENCY, { days: 5 } as never, NOW),
    ).rejects.toThrow(/not on a trial/);
  });

  it('adds the days to the later of the trial end and now', async () => {
    const running = setup(
      lockRow({ status: 'TRIALING', currentPeriodEnd: FUTURE }),
    );
    await running.service.extendTrial(
      OPERATOR,
      AGENCY,
      { days: 5, note: 'Demo' } as never,
      NOW,
    );
    const a = running.db.agencySubscription.update.mock.calls[0]![0] as {
      data: { currentPeriodEnd: Date };
    };
    expect(a.data.currentPeriodEnd.toISOString()).toBe(
      '2026-11-25T00:00:00.000Z',
    );
    const { data } = logged(running.db);
    expect(data).toMatchObject({
      action: 'TRIAL_EXTENDED',
      fromValue: { trialEndsAt: FUTURE.toISOString() },
    });
    expect(data.toValue).toMatchObject({ days: 5, reason: 'Demo' });

    const ended = setup(
      lockRow({ status: 'TRIALING', currentPeriodEnd: PAST }),
    );
    await ended.service.extendTrial(
      OPERATOR,
      AGENCY,
      { days: 2 } as never,
      NOW,
    );
    const b = ended.db.agencySubscription.update.mock.calls[0]![0] as {
      data: { trialEndsAt: Date };
    };
    expect(b.data.trialEndsAt.getTime()).toBe(NOW.getTime() + 2 * 86_400_000);
    expect(logged(ended.db).data.toValue).not.toHaveProperty('reason');
  });

  it('gives free days only to an active subscription, counted from the later of its end and now', async () => {
    const trial = setup(lockRow({ status: 'TRIALING' }));
    await expect(
      trial.service.grantComp(
        OPERATOR,
        AGENCY,
        { days: 3, reason: 'r' } as never,
        NOW,
      ),
    ).rejects.toThrow(ConflictException);

    const active = setup();
    await active.service.grantComp(
      OPERATOR,
      AGENCY,
      { days: 10, reason: 'Goodwill' } as never,
      NOW,
    );
    const u = active.db.agencySubscription.update.mock.calls[0]![0] as {
      data: { currentPeriodEnd: Date };
    };
    expect(u.data.currentPeriodEnd.toISOString()).toBe(
      '2026-11-30T00:00:00.000Z',
    );
    expect(logged(active.db).data).toMatchObject({ action: 'COMP_GRANTED' });

    const late = setup(lockRow({ currentPeriodEnd: PAST }));
    await late.service.grantComp(
      OPERATOR,
      AGENCY,
      { days: 1, reason: 'r' } as never,
      NOW,
    );
    const v = late.db.agencySubscription.update.mock.calls[0]![0] as {
      data: { currentPeriodEnd: Date };
    };
    expect(v.data.currentPeriodEnd.getTime()).toBe(NOW.getTime() + 86_400_000);
  });
});
