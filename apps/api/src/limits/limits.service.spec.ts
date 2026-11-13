import { HttpStatus } from '@nestjs/common';
import { BYTES_PER_MB, PLAN_LIMIT_REACHED } from '@fa/shared';
import type { PrismaService } from '../prisma/prisma.service.js';
import { LimitsService, PlanLimitException, usagePeriod } from './limits.service.js';

const AGENCY = '00000000-0000-4000-8000-0000000000aa';
const NOW = new Date('2026-11-13T06:00:00Z');
const PERIOD = new Date(Date.UTC(2026, 10, 1));

type Plan = Partial<Record<'maxSeats' | 'maxBranches' | 'maxStorageMb' | 'maxAiCalls' | 'maxApiCalls', number | null>>;

function setup(plan: Plan | null = {}, counts: { seats?: number; branches?: number; storage?: number | null } = {}) {
  const db = {
    $queryRaw: vi.fn(async (strings: TemplateStringsArray) => {
      const sql = strings.join('?');
      if (sql.includes('count(DISTINCT')) return [{ n: BigInt(counts.branches ?? 0) }];
      if (sql.includes('FOR UPDATE')) return [];
      if (sql.includes('lower("branch") = lower')) return [{ n: BigInt(counts.branches ?? 0) }];
      return [{ n: counts.storage === null ? null : BigInt(counts.storage ?? 0) }];
    }),
    $executeRaw: vi.fn().mockResolvedValue(1),
    agencySubscription: { findUnique: vi.fn().mockResolvedValue(plan === null ? null : { plan: { code: 'PRO', ...plan } }) },
    agencyUsage: { findMany: vi.fn().mockResolvedValue([]) },
    user: { count: vi.fn().mockResolvedValue(counts.seats ?? 0), findUnique: vi.fn() },
  };
  return { service: new LimitsService(db as unknown as PrismaService), db };
}

describe('PlanLimitException', () => {
  it('is a 402 whose body carries the code, the kind, the cap, the use and a sentence', () => {
    const e = new PlanLimitException('SEATS', 5, 5);
    expect(e.getStatus()).toBe(HttpStatus.PAYMENT_REQUIRED);
    expect(e.getResponse()).toMatchObject({ statusCode: 402, code: PLAN_LIMIT_REACHED, kind: 'SEATS', limit: 5, used: 5 });
    expect((e.getResponse() as { message: string }).message.length).toBeGreaterThan(0);
  });
});

describe('usagePeriod', () => {
  it('is the first day of the UTC month', () => {
    expect(usagePeriod(new Date('2026-12-31T23:59:59Z'))).toEqual(new Date(Date.UTC(2026, 11, 1)));
  });
});

describe('limitsOf', () => {
  it('reads the caps of the agency plan and turns storage megabytes into bytes', async () => {
    const { service, db } = setup({ maxSeats: 5, maxBranches: 2, maxStorageMb: 10, maxAiCalls: 100, maxApiCalls: 0 });
    expect(await service.limitsOf(AGENCY)).toEqual({ seats: 5, branches: 2, storageBytes: 10 * BYTES_PER_MB, aiCalls: 100, apiCalls: 0 });
    expect(db.agencySubscription.findUnique.mock.calls[0][0].where).toEqual({ agencyId: AGENCY });
  });

  it('puts no cap on an agency with no subscription or a null cap', async () => {
    const none = await setup(null).service.limitsOf(AGENCY);
    expect(none).toEqual({ seats: null, branches: null, storageBytes: null, aiCalls: null, apiCalls: null });
    const open = await setup({ maxSeats: null, maxStorageMb: null }).service.limitsOf(AGENCY);
    expect(open.seats).toBeNull();
    expect(open.storageBytes).toBeNull();
  });
});

describe('usageOf and snapshot', () => {
  it('counts live seats, branches and storage, and this month metered calls only', async () => {
    const { service, db } = setup({}, { seats: 4, branches: 2, storage: 2048 });
    db.agencyUsage.findMany.mockResolvedValue([{ kind: 'AI_CALLS', count: 7 }]);
    expect(await service.usageOf(AGENCY, NOW)).toEqual({ SEATS: 4, BRANCHES: 2, STORAGE_BYTES: 2048, AI_CALLS: 7, API_CALLS: 0 });
    expect(db.agencyUsage.findMany.mock.calls[0][0].where).toEqual({ agencyId: AGENCY, periodStart: PERIOD });
    expect(db.user.count.mock.calls[0][0].where).toEqual({ agencyId: AGENCY, archivedAt: null });
  });

  it('treats an empty storage sum as zero', async () => {
    const { service } = setup({}, { storage: null });
    expect((await service.usageOf(AGENCY, NOW)).STORAGE_BYTES).toBe(0);
  });

  it('gives the page the plan code, caps, use and the month start', async () => {
    const { service } = setup({ maxSeats: 3 }, { seats: 2 });
    const out = await service.snapshot(AGENCY, NOW);
    expect(out).toMatchObject({ planCode: 'PRO', periodStart: '2026-11-01' });
    expect(out.limits.seats).toBe(3);
    expect(out.usage.seats).toBe(2);
  });

  it('has an empty plan code when the agency has no subscription', async () => {
    expect((await setup(null).service.snapshot(AGENCY, NOW)).planCode).toBe('');
  });
});

describe('assertWithin', () => {
  it('does nothing when adding nothing, taking no lock', async () => {
    const { service, db } = setup({ maxSeats: 1 }, { seats: 1 });
    await service.assertWithin(db as never, AGENCY, 'SEATS', 0);
    expect(db.$queryRaw).not.toHaveBeenCalled();
  });

  it('locks the agency row before it counts, so two writes that each fit alone cannot both pass', async () => {
    const { service, db } = setup({ maxSeats: 5 }, { seats: 1 });
    await service.assertWithin(db as never, AGENCY, 'SEATS');
    expect(db.$queryRaw.mock.calls[0][0].join('?')).toContain('FOR UPDATE');
  });

  it('lets a write through when the plan has no cap for that kind', async () => {
    const { service, db } = setup({ maxSeats: null }, { seats: 99 });
    await expect(service.assertWithin(db as never, AGENCY, 'SEATS')).resolves.toBeUndefined();
    expect(db.user.count).not.toHaveBeenCalled();
  });

  it.each([
    ['SEATS', { maxSeats: 3 }, { seats: 3 }, 1],
    ['BRANCHES', { maxBranches: 2 }, { branches: 2 }, 1],
    ['STORAGE_BYTES', { maxStorageMb: 1 }, { storage: BYTES_PER_MB - 10 }, 11],
  ] as const)('refuses with 402 when %s would pass the plan, naming the cap and the use', async (kind, plan, counts, adding) => {
    const { service, db } = setup(plan, counts);
    const error = await service.assertWithin(db as never, AGENCY, kind, adding).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(PlanLimitException);
    expect((error as PlanLimitException).getResponse()).toMatchObject({ kind });
  });

  it('allows a write that lands exactly on the cap', async () => {
    const { service, db } = setup({ maxSeats: 3 }, { seats: 2 });
    await expect(service.assertWithin(db as never, AGENCY, 'SEATS')).resolves.toBeUndefined();
  });
});

describe('branchInUse', () => {
  it('says whether a live person of the agency already works from the branch, in any letter case', async () => {
    const yes = setup({}, { branches: 1 });
    expect(await yes.service.branchInUse(yes.db as never, AGENCY, 'Pune')).toBe(true);
    const no = setup({}, { branches: 0 });
    expect(await no.service.branchInUse(no.db as never, AGENCY, 'Pune')).toBe(false);
    const empty = setup();
    empty.db.$queryRaw.mockResolvedValue([]);
    expect(await empty.service.branchInUse(empty.db as never, AGENCY, 'Pune')).toBe(false);
  });
});

describe('consume', () => {
  it('counts a call without a cap check when the plan has no cap for it', async () => {
    const { service, db } = setup({ maxAiCalls: null });
    await service.consume(AGENCY, 'AI_CALLS', NOW);
    expect(db.$executeRaw).toHaveBeenCalledOnce();
    expect(String(db.$executeRaw.mock.calls[0][0].join(''))).not.toContain('WHERE "agency_usage"."count" <');
  });

  it('refuses at once when the cap is zero, counting nothing', async () => {
    const { service, db } = setup({ maxApiCalls: 0 });
    await expect(service.consume(AGENCY, 'API_CALLS', NOW)).rejects.toBeInstanceOf(PlanLimitException);
    expect(db.$executeRaw).not.toHaveBeenCalled();
  });

  it('raises the counter only while it is under the cap, in one statement', async () => {
    const { service, db } = setup({ maxAiCalls: 10 });
    await service.consume(AGENCY, 'AI_CALLS', NOW);
    const [strings, ...values] = db.$executeRaw.mock.calls[0];
    expect(strings.join('?')).toContain('WHERE "agency_usage"."count" <');
    expect(values).toEqual([AGENCY, 'AI_CALLS', PERIOD, 10]);
  });

  it('uses the API cap for API calls and refuses with the cap as the use when the row did not move', async () => {
    const { service, db } = setup({ maxAiCalls: 99, maxApiCalls: 5 });
    db.$executeRaw.mockResolvedValue(0);
    const error = await service.consume(AGENCY, 'API_CALLS', NOW).catch((e: unknown) => e);
    expect((error as PlanLimitException).getResponse()).toMatchObject({ kind: 'API_CALLS', limit: 5, used: 5 });
  });
});

describe('consumeForUser', () => {
  it('reads the agency from the user row and counts for it', async () => {
    const { service, db } = setup({ maxAiCalls: null });
    db.user.findUnique.mockResolvedValue({ agencyId: AGENCY });
    await service.consumeForUser('u1', 'AI_CALLS', NOW);
    expect(db.user.findUnique.mock.calls[0][0].where).toEqual({ id: 'u1' });
    expect(db.$executeRaw).toHaveBeenCalledOnce();
  });

  it('does nothing for an unknown user', async () => {
    const { service, db } = setup();
    db.user.findUnique.mockResolvedValue(null);
    await service.consumeForUser('ghost', 'AI_CALLS', NOW);
    expect(db.$executeRaw).not.toHaveBeenCalled();
  });
});
