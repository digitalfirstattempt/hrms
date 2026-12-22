import { describe, expect, it, vi } from 'vitest';
import { BYTES_PER_MB, PLAN_LIMIT_REACHED, planLimitMessage } from '@fa/shared';
import type { PrismaService } from '../prisma/prisma.service.js';
import {
  LimitsService,
  PlanLimitException,
  usagePeriod,
} from './limits.service.js';

const AGENCY = '00000000-0000-4000-8000-000000000001';

/** A database whose raw reads answer by query: the storage sum (`logoSize` is only in it) or the branch count. */
function dbWith(storageBytes: bigint) {
  const sql: string[] = [];
  const db = {
    user: { count: vi.fn().mockResolvedValue(0) },
    agencyUsage: { findMany: vi.fn().mockResolvedValue([]) },
    $queryRaw: vi.fn((strings: TemplateStringsArray, ...values: unknown[]) => {
      const text = strings.join('?');
      sql.push(text);
      expect(values.every((v) => v === AGENCY)).toBe(true);
      return Promise.resolve(
        text.includes('logoSize') ? [{ n: storageBytes }] : [{ n: 0n }],
      );
    }),
  };
  return { db: db as unknown as PrismaService, sql };
}

describe('LimitsService storage', () => {
  it('counts client GST certificate files with the agency files (T-2151c)', async () => {
    const { db, sql } = dbWith(1234n);
    const usage = await new LimitsService(db).usageOf(AGENCY, new Date(), db);
    expect(usage.STORAGE_BYTES).toBe(1234);
    const storage = sql.find((s) => s.includes('logoSize')) ?? '';
    expect(storage).toMatch(
      /sum\(g\."sizeBytes"\) FROM "client_gst_certificates" g\s+JOIN "clients" c ON c\."id" = g\."clientId" WHERE c\."agencyId" = \?/,
    );
  });

  it('counts client document files with the agency files (T-2346)', async () => {
    const { db, sql } = dbWith(1234n);
    await new LimitsService(db).usageOf(AGENCY, new Date(), db);
    const storage = sql.find((s) => s.includes('logoSize')) ?? '';
    expect(storage).toMatch(
      /sum\(d\."sizeBytes"\) FROM "client_documents" d\s+JOIN "clients" c ON c\."id" = d\."clientId" WHERE c\."agencyId" = \?/,
    );
  });

  it('reads no stored files as zero bytes', async () => {
    const { db } = dbWith(0n);
    const usage = await new LimitsService(db).usageOf(AGENCY, new Date(), db);
    expect(usage.STORAGE_BYTES).toBe(0);
  });
});

const SEAT_PLAN = {
  maxSeats: 10,
  maxBranches: 3,
  maxStorageMb: 2,
  maxAiCalls: 5,
  maxApiCalls: 9,
};

/** A db mock for the limit checks: raw reads answer by query text, in the order the code issues them. */
function limitsDb(
  over: {
    plan?: Record<string, number | null> | null;
    seats?: number;
    branches?: bigint;
    storage?: bigint;
    usage?: { kind: string; count: number }[];
  } = {},
) {
  const order: string[] = [];
  const plan = over.plan === undefined ? SEAT_PLAN : over.plan;
  const db = {
    agencySubscription: {
      findUnique: vi.fn(() => {
        order.push('limits');
        return Promise.resolve(
          plan ? { plan: { code: 'PRO', name: 'Pro plan', ...plan } } : null,
        );
      }),
    },
    user: {
      count: vi.fn(() => {
        order.push('seats');
        return Promise.resolve(over.seats ?? 0);
      }),
    },
    agencyUsage: { findMany: vi.fn(() => Promise.resolve(over.usage ?? [])) },
    $queryRaw: vi.fn((strings: TemplateStringsArray) => {
      const text = strings.join('?');
      if (text.includes('FOR UPDATE')) {
        order.push('lock');
        return Promise.resolve([]);
      }
      if (text.includes('logoSize')) {
        order.push('storage');
        return Promise.resolve([{ n: over.storage ?? 0n }]);
      }
      order.push('branches');
      return Promise.resolve([{ n: over.branches ?? 0n }]);
    }),
    $executeRaw: vi.fn(),
  };
  return {
    db,
    order,
    service: new LimitsService(db as unknown as PrismaService),
  };
}

describe('LimitsService.limitsOf', () => {
  it('is all null without a subscription', async () => {
    const { service, db } = limitsDb({ plan: null });
    expect(await service.limitsOf(AGENCY)).toEqual({
      seats: null,
      branches: null,
      storageBytes: null,
      aiCalls: null,
      apiCalls: null,
    });
    expect(db.agencySubscription.findUnique).toHaveBeenCalledWith(
      expect.objectContaining({ where: { agencyId: AGENCY } }),
    );
  });

  it('turns megabytes into bytes and keeps null caps null', async () => {
    const { service } = limitsDb();
    expect(await service.limitsOf(AGENCY)).toEqual({
      seats: 10,
      branches: 3,
      storageBytes: 2 * BYTES_PER_MB,
      aiCalls: 5,
      apiCalls: 9,
    });
    const open = limitsDb({ plan: { ...SEAT_PLAN, maxStorageMb: null } });
    expect((await open.service.limitsOf(AGENCY)).storageBytes).toBeNull();
  });

  it('treats a zero storage cap as a cap of zero, not no cap', async () => {
    const { service } = limitsDb({ plan: { ...SEAT_PLAN, maxStorageMb: 0 } });
    expect((await service.limitsOf(AGENCY)).storageBytes).toBe(0);
  });

  it('reads through the client it is given', async () => {
    const own = limitsDb();
    const other = limitsDb({ plan: { ...SEAT_PLAN, maxSeats: 99 } });
    const out = await own.service.limitsOf(
      AGENCY,
      other.db as unknown as PrismaService,
    );
    expect(out.seats).toBe(99);
    expect(own.db.agencySubscription.findUnique).not.toHaveBeenCalled();
  });
});

describe('usagePeriod', () => {
  it.each([
    ['2026-11-30T23:30:00Z', '2026-11-01'],
    ['2026-12-01T00:00:00Z', '2026-12-01'],
    ['2026-12-15T10:00:00Z', '2026-12-01'],
  ])('%s falls in the UTC month starting %s', (now, first) => {
    expect(usagePeriod(new Date(now)).toISOString().slice(0, 10)).toBe(first);
  });
});

describe('LimitsService.snapshot', () => {
  it('has an empty plan code without a subscription and the period of now', async () => {
    const { service } = limitsDb({ plan: null });
    const out = await service.snapshot(
      AGENCY,
      new Date('2026-12-15T10:00:00Z'),
    );
    expect(out.planCode).toBe('');
    expect(out.planName).toBe('');
    expect(out.periodStart).toBe('2026-12-01');
  });

  it('maps the plan code, caps and usage', async () => {
    const { service } = limitsDb({
      seats: 3,
      branches: 2n,
      storage: 1000n,
      usage: [
        { kind: 'AI_CALLS', count: 5 },
        { kind: 'API_CALLS', count: 9 },
      ],
    });
    const out = await service.snapshot(
      AGENCY,
      new Date('2026-12-15T10:00:00Z'),
    );
    expect(out.planCode).toBe('PRO');
    expect(out.planName).toBe('Pro plan');
    expect(out.limits.seats).toBe(10);
    expect(out.usage).toEqual({
      seats: 3,
      branches: 2,
      storageBytes: 1000,
      aiCalls: 5,
      apiCalls: 9,
    });
  });
});

describe('LimitsService.usageOf', () => {
  it('reads zero for metered kinds with no counter row, for this period', async () => {
    const { service, db } = limitsDb();
    const now = new Date('2026-11-30T23:30:00Z');
    const out = await service.usageOf(AGENCY, now);
    expect(out.AI_CALLS).toBe(0);
    expect(out.API_CALLS).toBe(0);
    expect(db.agencyUsage.findMany).toHaveBeenCalledWith({
      where: {
        agencyId: AGENCY,
        periodStart: new Date('2026-11-01T00:00:00Z'),
      },
      select: { kind: true, count: true },
    });
  });

  it('counts live, unarchived seats of the agency', async () => {
    const { service, db } = limitsDb({ seats: 4 });
    expect((await service.usageOf(AGENCY)).SEATS).toBe(4);
    expect(db.user.count).toHaveBeenCalledWith({
      where: { agencyId: AGENCY, archivedAt: null },
    });
  });

  it('counts distinct live branches from the database row', async () => {
    const { service } = limitsDb({ branches: 3n });
    expect((await service.usageOf(AGENCY)).BRANCHES).toBe(3);
  });
});

describe('LimitsService.assertWithin', () => {
  it.each([0, -1])('returns at once when adding %i', async (adding) => {
    const { service, db } = limitsDb();
    await service.assertWithin(db as never, AGENCY, 'SEATS', adding);
    expect(db.$queryRaw).not.toHaveBeenCalled();
    expect(db.agencySubscription.findUnique).not.toHaveBeenCalled();
  });

  it('returns when the plan has no cap for the kind, without counting', async () => {
    const { service, db } = limitsDb({
      plan: { ...SEAT_PLAN, maxSeats: null },
    });
    await service.assertWithin(db as never, AGENCY, 'SEATS');
    expect(db.user.count).not.toHaveBeenCalled();
  });

  it('allows a write that lands exactly on the cap', async () => {
    const { service, db } = limitsDb({ seats: 9 });
    await expect(
      service.assertWithin(db as never, AGENCY, 'SEATS', 1),
    ).resolves.toBeUndefined();
  });

  it('throws a 402 with the code, kind, cap and use past the cap', async () => {
    const { service, db } = limitsDb({ seats: 10 });
    const error = await service
      .assertWithin(db as never, AGENCY, 'SEATS', 1)
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(PlanLimitException);
    const exception = error as PlanLimitException;
    expect(exception.getStatus()).toBe(402);
    expect(exception.getResponse()).toEqual({
      statusCode: 402,
      error: 'Payment Required',
      code: PLAN_LIMIT_REACHED,
      kind: 'SEATS',
      limit: 10,
      used: 10,
      message: planLimitMessage('SEATS', 10),
    });
  });

  it('locks the agency row before it reads the caps and the counts', async () => {
    const { service, db, order } = limitsDb({ seats: 0 });
    await service.assertWithin(db as never, AGENCY, 'SEATS');
    expect(order).toEqual(['lock', 'limits', 'seats']);
  });

  it('checks storage by the bytes added', async () => {
    const plan = { ...SEAT_PLAN, maxStorageMb: null };
    const ok = limitsDb({ plan: { ...plan, maxStorageMb: 1 }, storage: 900n });
    // 1 MB cap: 900 bytes used, adding the rest of the megabyte lands on the cap.
    await expect(
      ok.service.assertWithin(
        ok.db as never,
        AGENCY,
        'STORAGE_BYTES',
        BYTES_PER_MB - 900,
      ),
    ).resolves.toBeUndefined();
    const over = limitsDb({
      plan: { ...plan, maxStorageMb: 1 },
      storage: 900n,
    });
    const error = await over.service
      .assertWithin(
        over.db as never,
        AGENCY,
        'STORAGE_BYTES',
        BYTES_PER_MB - 899,
      )
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(PlanLimitException);
    expect((error as PlanLimitException).getResponse()).toMatchObject({
      kind: 'STORAGE_BYTES',
      limit: BYTES_PER_MB,
      used: 900,
    });
  });

  it('maps each counted kind to its own cap and count', async () => {
    const branches = limitsDb({ branches: 3n });
    await expect(
      branches.service.assertWithin(branches.db as never, AGENCY, 'BRANCHES'),
    ).rejects.toBeInstanceOf(PlanLimitException);
    expect(branches.order).toContain('branches');
    expect(branches.order).not.toContain('seats');

    const seats = limitsDb({ seats: 5, branches: 3n });
    await expect(
      seats.service.assertWithin(seats.db as never, AGENCY, 'SEATS'),
    ).resolves.toBeUndefined();
    expect(seats.order).not.toContain('branches');
  });
});

describe('LimitsService.branchInUse', () => {
  it.each([
    [[{ n: 1n }], true],
    [[{ n: 0n }], false],
    [[], false],
  ])('row set %# answers %s', async (rows, expected) => {
    const { service, db } = limitsDb();
    db.$queryRaw.mockResolvedValueOnce(rows as never);
    expect(await service.branchInUse(db as never, AGENCY, 'Pune')).toBe(
      expected,
    );
  });

  it('compares in lower case, for live people of the agency only', async () => {
    const { service, db } = limitsDb();
    db.$queryRaw.mockResolvedValueOnce([{ n: 0n }] as never);
    await service.branchInUse(db as never, AGENCY, 'Pune');
    const call = db.$queryRaw.mock.calls[0] as unknown as [
      TemplateStringsArray,
      ...unknown[],
    ];
    expect(call[0].join('?')).toContain('lower("branch") = lower(?)');
    expect(call[0].join('?')).toContain('"archivedAt" IS NULL');
    expect(call.slice(1)).toEqual([AGENCY, 'Pune']);
  });
});

describe('LimitsService.consume', () => {
  const NOW = new Date('2026-11-30T23:30:00Z');

  it('counts without a cap in one unconditional upsert', async () => {
    const { service, db } = limitsDb({
      plan: { ...SEAT_PLAN, maxAiCalls: null },
    });
    await service.consume(AGENCY, 'AI_CALLS', NOW);
    expect(db.$executeRaw).toHaveBeenCalledTimes(1);
    const [strings, ...values] = db.$executeRaw.mock.calls[0] as unknown as [
      TemplateStringsArray,
      ...unknown[],
    ];
    expect(strings.join('?')).not.toContain('WHERE');
    expect(values).toEqual([
      AGENCY,
      'AI_CALLS',
      new Date('2026-11-01T00:00:00Z'),
    ]);
  });

  it('refuses a zero cap without writing', async () => {
    const { service, db } = limitsDb({ plan: { ...SEAT_PLAN, maxAiCalls: 0 } });
    const error = await service
      .consume(AGENCY, 'AI_CALLS', NOW)
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(PlanLimitException);
    expect((error as PlanLimitException).getResponse()).toMatchObject({
      kind: 'AI_CALLS',
      limit: 0,
      used: 0,
    });
    expect(db.$executeRaw).not.toHaveBeenCalled();
  });

  it('succeeds under the cap with the cap bound in the conditional upsert', async () => {
    const { service, db } = limitsDb();
    db.$executeRaw.mockResolvedValue(1);
    await expect(
      service.consume(AGENCY, 'AI_CALLS', NOW),
    ).resolves.toBeUndefined();
    const [strings, ...values] = db.$executeRaw.mock.calls[0] as unknown as [
      TemplateStringsArray,
      ...unknown[],
    ];
    expect(strings.join('?')).toContain('"agency_usage"."count" < ?');
    expect(values.at(-1)).toBe(5);
  });

  it('throws a 402 when the conditional upsert takes no row', async () => {
    const { service, db } = limitsDb();
    db.$executeRaw.mockResolvedValue(0);
    const error = await service
      .consume(AGENCY, 'API_CALLS', NOW)
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(PlanLimitException);
    expect((error as PlanLimitException).getResponse()).toMatchObject({
      kind: 'API_CALLS',
      limit: 9,
      used: 9,
    });
  });

  it('reads the API cap for API calls and the AI cap for AI calls', async () => {
    const { service, db } = limitsDb({
      plan: { ...SEAT_PLAN, maxAiCalls: 1, maxApiCalls: 9 },
    });
    db.$executeRaw.mockResolvedValue(1);
    await service.consume(AGENCY, 'API_CALLS', NOW);
    await service.consume(AGENCY, 'AI_CALLS', NOW);
    const bound = db.$executeRaw.mock.calls.map((c) =>
      (c as unknown as unknown[]).at(-1),
    );
    expect(bound).toEqual([9, 1]);
  });

  it('puts a December write in the December period', async () => {
    const { service, db } = limitsDb({
      plan: { ...SEAT_PLAN, maxAiCalls: null },
    });
    await service.consume(AGENCY, 'AI_CALLS', new Date('2026-12-01T00:00:00Z'));
    const call = db.$executeRaw.mock.calls[0] as unknown as unknown[];
    expect(call).toContainEqual(new Date('2026-12-01T00:00:00Z'));
  });
});

describe('LimitsService.consumeForUser', () => {
  it('meters the agency of the user', async () => {
    const { service, db } = limitsDb({
      plan: { ...SEAT_PLAN, maxAiCalls: null },
    });
    const withUser = Object.assign(db, {
      user: {
        ...db.user,
        findUnique: vi.fn().mockResolvedValue({ agencyId: AGENCY }),
      },
    });
    await service.consumeForUser('u1', 'AI_CALLS');
    expect(withUser.user.findUnique).toHaveBeenCalledWith({
      where: { id: 'u1' },
      select: { agencyId: true },
    });
    const call = db.$executeRaw.mock.calls[0] as unknown as unknown[];
    expect(call).toContain(AGENCY);
  });

  it('does nothing for an unknown user', async () => {
    const { service, db } = limitsDb();
    Object.assign(db, {
      user: { ...db.user, findUnique: vi.fn().mockResolvedValue(null) },
    });
    await expect(
      service.consumeForUser('gone', 'AI_CALLS'),
    ).resolves.toBeUndefined();
    expect(db.$executeRaw).not.toHaveBeenCalled();
  });
});
