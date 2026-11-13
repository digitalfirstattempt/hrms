import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { ADOPTION_MODULES, PLATFORM_AGENCY_ID, USAGE_ADOPTION_DAYS, USAGE_HISTORY_MONTHS, USAGE_TREND_MONTHS } from '@fa/shared';
import type { LimitsService } from '../limits/limits.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { lastMonths } from './analytics-math.js';
import { UsageAnalyticsService } from './usage-analytics.service.js';

const AGENCY = '00000000-0000-4000-8000-0000000000aa';
const NOW = new Date('2026-11-13T06:00:00Z');
const operator = { role: 'BOSS' as const, agencyId: PLATFORM_AGENCY_ID, platformAdmin: true };

const snapshot = { planCode: 'PRO', limits: { seats: 10 }, usage: { seats: 4, aiCalls: 1 } };

const COUNT_TABLES = ['client', 'requirement', 'candidate', 'submission', 'interview', 'joining', 'invoice', 'attendanceDay', 'payslip', 'task', 'lead', 'expense', 'vendor', 'supportRequest'];

function setup() {
  const prisma: Record<string, unknown> = {
    agency: { findUnique: vi.fn().mockResolvedValue({ id: AGENCY, code: 7, name: 'Acme' }), findMany: vi.fn().mockResolvedValue([]), count: vi.fn().mockResolvedValue(0) },
    agencyUsage: { findMany: vi.fn().mockResolvedValue([]) },
    $queryRaw: vi.fn().mockResolvedValue([]),
  };
  for (const t of COUNT_TABLES) prisma[t] = { count: vi.fn().mockResolvedValue(0) };
  const limits = { snapshot: vi.fn().mockResolvedValue(snapshot) };
  const service = new UsageAnalyticsService(prisma as unknown as PrismaService, limits as unknown as LimitsService);
  return { service, prisma: prisma as Record<string, { count: ReturnType<typeof vi.fn>; findMany: ReturnType<typeof vi.fn>; findUnique: ReturnType<typeof vi.fn> }> & { $queryRaw: ReturnType<typeof vi.fn> }, limits };
}

describe('forAgency', () => {
  it('is 404 for an agency that does not exist', async () => {
    const { service, prisma } = setup();
    prisma.agency.findUnique.mockResolvedValue(null);
    await expect(service.forAgency(AGENCY, NOW)).rejects.toBeInstanceOf(NotFoundException);
  });

  it('counts adoption only for records created in the window and reaches every module through the agency roots', async () => {
    const { service, prisma } = setup();
    prisma.client.count.mockResolvedValue(2);
    prisma.supportRequest.count.mockResolvedValue(1);
    const out = await service.forAgency(AGENCY, NOW);
    const since = new Date(NOW.getTime() - USAGE_ADOPTION_DAYS * 86_400_000);
    expect(prisma.client.count.mock.calls[0][0].where).toEqual({ agencyId: AGENCY, createdAt: { gte: since } });
    expect(prisma.requirement.count.mock.calls[0][0].where.client).toEqual({ agencyId: AGENCY });
    expect(prisma.submission.count.mock.calls[0][0].where.candidate).toEqual({ agencyId: AGENCY });
    expect(prisma.interview.count.mock.calls[0][0].where.submission).toEqual({ candidate: { agencyId: AGENCY } });
    expect(out.adoption.modules.map((m) => m.module)).toEqual([...ADOPTION_MODULES]);
    expect(out.adoption).toMatchObject({ days: USAGE_ADOPTION_DAYS, modulesInUse: 2, modulesTotal: ADOPTION_MODULES.length });
    expect(out).toMatchObject({ agencyId: AGENCY, agencyName: 'Acme', planCode: 'PRO', people: { seats: 4 } });
  });

  it('sums each month metered calls into the history, zero for a month with none', async () => {
    const { service, prisma } = setup();
    const months = lastMonths(NOW, USAGE_HISTORY_MONTHS);
    const last = months.at(-1) as string;
    prisma.agencyUsage.findMany.mockResolvedValue([
      { kind: 'AI_CALLS', periodStart: new Date(`${last}-01T00:00:00Z`), count: 5 },
      { kind: 'AI_CALLS', periodStart: new Date(`${last}-01T00:00:00Z`), count: 2 },
      { kind: 'API_CALLS', periodStart: new Date(`${last}-01T00:00:00Z`), count: 9 },
    ]);
    const out = await service.forAgency(AGENCY, NOW);
    expect(out.history).toHaveLength(USAGE_HISTORY_MONTHS);
    expect(out.history.at(-1)).toEqual({ month: last, aiCalls: 7, apiCalls: 9 });
    expect(out.history[0]).toMatchObject({ aiCalls: 0, apiCalls: 0 });
    expect(prisma.agencyUsage.findMany.mock.calls[0][0].where.agencyId).toBe(AGENCY);
  });

  it('builds the monthly trend from seats at each month end and the records each module created that month', async () => {
    const { service, prisma } = setup();
    const months = lastMonths(NOW, USAGE_TREND_MONTHS);
    const lastMonth = months.at(-1) as string;
    prisma.$queryRaw
      .mockResolvedValueOnce([{ n: BigInt(3) }]) // active people
      .mockResolvedValueOnce(months.map((_m, i) => ({ n: BigInt(i + 1) })))
      .mockResolvedValueOnce([{ module: 'CLIENTS', month: lastMonth, n: BigInt(4) }, { module: 'TASKS', month: lastMonth, n: BigInt(1) }]);
    const out = await service.forAgency(AGENCY, NOW);
    expect(out.people.activeInWindow).toBe(3);
    expect(out.trends).toHaveLength(USAGE_TREND_MONTHS);
    expect(out.trends[0].seats).toBe(1);
    expect(out.trends.at(-1)).toMatchObject({ month: lastMonth, seats: USAGE_TREND_MONTHS, modulesInUse: 2 });
    expect(out.trends.at(-1)?.modules.find((m) => m.module === 'CLIENTS')?.count).toBe(4);
    expect(out.trends[0].modulesInUse).toBe(0);
  });

  it('answers zero seats for a month the seat query returned no row for, and zero active people when nobody was seen', async () => {
    const { service, prisma } = setup();
    prisma.$queryRaw.mockResolvedValueOnce([]).mockResolvedValueOnce([]).mockResolvedValueOnce([]);
    const out = await service.forAgency(AGENCY, NOW);
    expect(out.people.activeInWindow).toBe(0);
    expect(out.trends.every((t) => t.seats === 0)).toBe(true);
  });
});

describe('platform views', () => {
  it.each([
    ['an Owner of another agency', { ...operator, agencyId: AGENCY }],
    ['the platform Owner without the admin flag', { ...operator, platformAdmin: false }],
    ['a Manager of the platform agency', { ...operator, role: 'MANAGER' as const }],
  ])('refuse %s with 403 before any query', async (_n, caller) => {
    const { service, prisma, limits } = setup();
    await expect(service.platformOne(caller, AGENCY)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(service.platformList(caller, { page: 1, pageSize: 10 } as never, NOW)).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.agency.findUnique).not.toHaveBeenCalled();
    expect(prisma.agency.findMany).not.toHaveBeenCalled();
    expect(limits.snapshot).not.toHaveBeenCalled();
  });

  it('shows the operator any agency', async () => {
    const { service } = setup();
    expect((await service.platformOne(operator, AGENCY)).agencyName).toBe('Acme');
  });

  it('lists live customer agencies only (never the platform agency), filtered by name, with their figures', async () => {
    const { service, prisma, limits } = setup();
    prisma.agency.findMany.mockResolvedValue([{ id: AGENCY, code: 7, name: 'Acme' }]);
    prisma.agency.count.mockResolvedValue(1);
    prisma.$queryRaw.mockResolvedValue([{ n: BigInt(2) }]);
    const out = await service.platformList(operator, { page: 1, pageSize: 10, q: 'acm' } as never, NOW);
    expect(prisma.agency.findMany.mock.calls[0][0].where).toEqual({ id: { not: PLATFORM_AGENCY_ID }, archivedAt: null, name: { contains: 'acm', mode: 'insensitive' } });
    expect(limits.snapshot).toHaveBeenCalledWith(AGENCY, NOW);
    expect(out.items[0]).toMatchObject({ agencyId: AGENCY, agencyName: 'Acme', planCode: 'PRO', activeInWindow: 2 });
    expect(out.total).toBe(1);
    await service.platformList(operator, { page: 1, pageSize: 10 } as never, NOW);
    expect(prisma.agency.findMany.mock.calls[1][0].where).not.toHaveProperty('name');
  });
});
