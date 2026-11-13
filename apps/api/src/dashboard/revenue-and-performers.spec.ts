import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { vi } from 'vitest';
import type { AppSettingsService } from '../app-settings/app-settings.service.js';
import { invoiceScope, peopleScope } from '../common/data-scope.js';
import { issuedBetween } from '../invoices/invoice-totals.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { monthStarts, RevenueService } from './revenue.service.js';
import { TeamPerformersService } from './team-performers.service.js';

const AGENCY = '00000000-0000-4000-8000-000000000001';
const owner = { agencyId: AGENCY, id: 'owner1', role: 'BOSS' as const };
const manager = { agencyId: AGENCY, id: 'mgr1', role: 'MANAGER' as const };
/** 13 Nov 2026 India. */
const NOW = new Date('2026-11-13T06:00:00Z');

describe('monthStarts', () => {
  it('lists the first day of each month oldest first, across a year end', () => {
    expect(monthStarts('2026-11-13', 3)).toEqual(['2026-09-01', '2026-10-01', '2026-11-01']);
    expect(monthStarts('2026-01-31', 3)).toEqual(['2025-11-01', '2025-12-01', '2026-01-01']);
    expect(monthStarts('2026-03-05', 1)).toEqual(['2026-03-01']);
  });
});

describe('RevenueService', () => {
  function build(sums: (number | null)[], settings: Record<string, number> = { 'dashboard.revenueChartMonths': 3, 'revenue.monthlyTargetRupees': 0 }) {
    const prisma = {
      invoice: {
        aggregate: vi.fn((args: unknown) => args),
      },
      $transaction: vi.fn((queries: unknown[]) =>
        Promise.resolve(queries.map((_, i) => ({ _sum: { totalPaise: sums[i] ?? null, settledPaise: 0 } }))),
      ),
    };
    const settingsSvc = { get: vi.fn((key: string) => Promise.resolve(settings[key])) };
    return {
      svc: new RevenueService(prisma as unknown as PrismaService, settingsSvc as unknown as AppSettingsService),
      prisma,
      settingsSvc,
    };
  }

  it.each(['TL', 'RECRUITER', 'ACCOUNTS'] as const)('refuses %s with 403 before reading anything', async (role) => {
    const { svc, prisma } = build([]);
    await expect(svc.get({ agencyId: AGENCY, id: 'u', role }, NOW)).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.invoice.aggregate).not.toHaveBeenCalled();
  });

  it('sums issued invoices per month in the caller invoice scope, over the number of months in the setting', async () => {
    const { svc, prisma } = build([100_000, 200_000, 300_000]);
    const out = await svc.get(manager, NOW);
    expect(out.months).toEqual([
      { month: '2026-09', revenuePaise: 100_000 },
      { month: '2026-10', revenuePaise: 200_000 },
      { month: '2026-11', revenuePaise: 300_000 },
    ]);
    expect(prisma.invoice.aggregate).toHaveBeenCalledTimes(3);
    expect(prisma.invoice.aggregate.mock.calls[1]![0]).toEqual({
      where: {
        AND: [{ AND: [invoiceScope(manager), issuedBetween('2026-10-01', '2026-10-31')] }, { status: 'ISSUED' }],
      },
      _sum: { totalPaise: true, settledPaise: true },
    });
  });

  it('gives the change against last month as a percent, none when last month was zero', async () => {
    const up = await build([100_000, 200_000, 300_000]).svc.get(manager, NOW);
    expect(up.changePercent).toBe(50);
    const flat = await build([0, 0, 500]).svc.get(manager, NOW);
    expect(flat.changePercent).toBeNull();
    const down = await build([0, 400_000, 300_000]).svc.get(manager, NOW);
    expect(down.changePercent).toBe(-25);
  });

  it('shows the Owner the monthly target in paise and the progress of this month against it', async () => {
    const { svc, settingsSvc } = build([0, 100_000, 250_000], { 'dashboard.revenueChartMonths': 3, 'revenue.monthlyTargetRupees': 10_000 });
    const out = await svc.get(owner, NOW);
    expect(out.targetPaise).toBe(1_000_000);
    expect(out.progressPercent).toBe(25);
    expect(settingsSvc.get).toHaveBeenCalledWith('revenue.monthlyTargetRupees', AGENCY);
  });

  it('shows the Owner no target when none is set, and a Manager never reads the target at all', async () => {
    const none = await build([0, 0, 5]).svc.get(owner, NOW);
    expect(none).toMatchObject({ targetPaise: null, progressPercent: null });
    const { svc, settingsSvc } = build([0, 0, 5], { 'dashboard.revenueChartMonths': 3, 'revenue.monthlyTargetRupees': 999 });
    const out = await svc.get(manager, NOW);
    expect(out.targetPaise).toBeNull();
    expect(settingsSvc.get).not.toHaveBeenCalledWith('revenue.monthlyTargetRupees', expect.anything());
  });

  it('reads the current month by the India date, not UTC', async () => {
    const { svc } = build([1, 2, 3]);
    const out = await svc.get(manager, new Date('2026-11-30T20:00:00Z'));
    expect(out.months.at(-1)?.month).toBe('2026-12');
  });

  it('reads "now" when none is passed', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    try {
      const out = await build([1, 2, 3]).svc.get(manager);
      expect(out.months.at(-1)?.month).toBe('2026-11');
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('TeamPerformersService', () => {
  function build(people: object[], scoresByOwner: Record<string, { s: number; j: number }> = {}) {
    const db = {
      user: { findMany: vi.fn().mockResolvedValue(people) },
      submission: {
        groupBy: vi
          .fn()
          .mockResolvedValueOnce(Object.entries(scoresByOwner).map(([ownerId, v]) => ({ ownerId, _count: { _all: v.s } })))
          .mockResolvedValueOnce(Object.entries(scoresByOwner).map(([ownerId, v]) => ({ ownerId, _count: { _all: v.j } }))),
      },
    };
    const prisma = { $transaction: vi.fn((fn: (t: typeof db) => unknown) => fn(db)) };
    return { svc: new TeamPerformersService(prisma as unknown as PrismaService), db };
  }
  const tl = { agencyId: AGENCY, id: 'tl1', role: 'TL' as const, reportsToId: 'mgr1' };

  it('reads active recruiters in the caller people scope by name and reports the team size and month', async () => {
    const { svc, db } = build([{ id: 'a', name: 'Asha' }, { id: 'b', name: 'Ravi' }], { a: { s: 5, j: 2 }, b: { s: 3, j: 0 } });
    const out = await svc.get(tl, NOW);
    expect(db.user.findMany).toHaveBeenCalledWith({
      where: { AND: [peopleScope(tl), { role: 'RECRUITER' }, { archivedAt: null }] },
      select: { id: true, name: true },
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
      take: 1001,
    });
    expect(out).toMatchObject({ month: '2026-11', teamSize: 2 });
    expect(JSON.stringify(out)).toContain('Asha');
  });

  it('shows a team of nobody with no performers', async () => {
    const { svc } = build([]);
    const out = await svc.get(tl, NOW);
    expect(out.teamSize).toBe(0);
  });

  it('refuses a team above the leaderboard cap with 400', async () => {
    const people = Array.from({ length: 1001 }, (_, i) => ({ id: `p${i}`, name: `P${i}` }));
    const { svc } = build(people);
    await expect(svc.get(tl, NOW)).rejects.toBeInstanceOf(BadRequestException);
  });

  it('counts a recruiter with no activity as zero and reads the current month when no time is passed', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    try {
      const { svc } = build([{ id: 'a', name: 'Asha' }]);
      const out = await svc.get(tl);
      expect(out.month).toBe('2026-11');
      expect(out.teamSize).toBe(1);
    } finally {
      vi.useRealTimers();
    }
  });
});
