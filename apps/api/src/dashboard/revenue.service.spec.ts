import { ForbiddenException } from '@nestjs/common';
import type { Role } from '@fa/shared';
import type { AppSettingsService } from '../app-settings/app-settings.service.js';
import { invoiceScope } from '../common/data-scope.js';
import { READ_TRANSACTION } from '../common/transaction-options.js';
import { issuedBetween, totalsArgs } from '../invoices/invoice-totals.js';
import type { PermissionsService } from '../permissions/permissions.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { monthStarts, RevenueService } from './revenue.service.js';

const AGENCY = '00000000-0000-4000-8000-000000000001';
const as = (role: Role) => ({ id: 'me', role, agencyId: AGENCY });
// 20:00 UTC on 5 Dec is already 6 Dec in India.
const NOW = new Date('2026-12-05T20:00:00Z');

describe('monthStarts', () => {
  it('lists the first day of each of the last months, oldest first', () => {
    expect(monthStarts('2026-12-06', 3)).toEqual([
      '2026-10-01',
      '2026-11-01',
      '2026-12-01',
    ]);
  });

  it('covers twelve months back to January', () => {
    const starts = monthStarts('2026-12-06', 12);
    expect(starts).toHaveLength(12);
    expect(starts[0]).toBe('2026-01-01');
    expect(starts[11]).toBe('2026-12-01');
  });

  it('crosses the year boundary', () => {
    expect(monthStarts('2027-02-10', 4)).toEqual([
      '2026-11-01',
      '2026-12-01',
      '2027-01-01',
      '2027-02-01',
    ]);
  });

  it('counts the month of the last day of a month as this one, and never skips February', () => {
    expect(monthStarts('2026-03-31', 2)).toEqual(['2026-02-01', '2026-03-01']);
    expect(monthStarts('2027-03-01', 3)).toEqual([
      '2027-01-01',
      '2027-02-01',
      '2027-03-01',
    ]);
  });
});

describe('RevenueService', () => {
  type Fn = ReturnType<typeof vi.fn>;
  let prisma: { invoice: { aggregate: Fn }; $transaction: Fn };
  let settings: { get: Fn };
  let service: RevenueService;

  /** Aggregate answers, oldest month first; a missing one reads as an empty month. */
  const totals = (...paise: (number | null)[]) => {
    let call = 0;
    prisma.invoice.aggregate.mockImplementation(() => {
      const total = paise[call++] ?? null;
      return Promise.resolve({
        _sum: { totalPaise: total, settledPaise: null },
      });
    });
  };
  const setting = (values: Record<string, number>) =>
    settings.get.mockImplementation((key: string) =>
      Promise.resolve(values[key]),
    );

  let permissions: { can: ReturnType<typeof vi.fn> };

  beforeEach(() => {
    prisma = {
      invoice: { aggregate: vi.fn() },
      $transaction: vi.fn((ops: Promise<unknown>[]) => Promise.all(ops)),
    };
    settings = { get: vi.fn() };
    permissions = { can: vi.fn().mockResolvedValue(true) };
    setting({ 'dashboard.revenueChartMonths': 6 });
    totals();
    service = new RevenueService(
      prisma as unknown as PrismaService,
      settings as unknown as AppSettingsService,
      permissions as unknown as PermissionsService,
    );
  });

  it.each<Role>(['TL', 'RECRUITER', 'ACCOUNTS'])(
    'is 403 for %s before any read',
    async (role) => {
      await expect(service.get(as(role), NOW)).rejects.toThrow(
        new ForbiddenException('You do not have permission to do this.'),
      );
      expect(settings.get).not.toHaveBeenCalled();
      expect(prisma.$transaction).not.toHaveBeenCalled();
    },
  );

  it('is 403 for a Manager whose Invoices permission is off, before any read (T-2508)', async () => {
    permissions.can.mockResolvedValue(false);
    await expect(service.get(as('MANAGER'), NOW)).rejects.toThrow(
      ForbiddenException,
    );
    expect(permissions.can).toHaveBeenCalledWith(
      as('MANAGER'),
      'invoices',
      'view',
    );
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('reads the month count from the caller’s agency settings', async () => {
    setting({ 'dashboard.revenueChartMonths': 3 });
    const res = await service.get(as('MANAGER'), NOW);
    expect(settings.get).toHaveBeenCalledWith(
      'dashboard.revenueChartMonths',
      AGENCY,
    );
    expect(res.months.map((m) => m.month)).toEqual([
      '2026-10',
      '2026-11',
      '2026-12',
    ]);
  });

  it('sums one invoice aggregate per month under the invoice scope, in a read transaction', async () => {
    const user = as('MANAGER');
    await service.get(user, NOW);
    expect(prisma.invoice.aggregate).toHaveBeenCalledTimes(6);
    const starts = monthStarts('2026-12-06', 6);
    const ends = [
      '2026-07-31',
      '2026-08-31',
      '2026-09-30',
      '2026-10-31',
      '2026-11-30',
      '2026-12-31',
    ];
    starts.forEach((start, i) => {
      expect(prisma.invoice.aggregate.mock.calls[i][0]).toEqual(
        totalsArgs({
          AND: [invoiceScope(user), issuedBetween(start, ends[i])],
        }),
      );
    });
    expect(prisma.$transaction).toHaveBeenCalledWith(
      expect.any(Array),
      READ_TRANSACTION,
    );
  });

  it('uses the India day of `now` for the window: the last month is December, not November', async () => {
    const res = await service.get(
      as('BOSS'),
      new Date('2026-11-30T20:00:00Z'), // 1 Dec in India
    );
    expect(res.months.at(-1)?.month).toBe('2026-12');
    const last = prisma.invoice.aggregate.mock.calls.at(-1)?.[0];
    expect(last).toEqual(
      totalsArgs({
        AND: [
          invoiceScope(as('BOSS')),
          issuedBetween('2026-12-01', '2026-12-31'),
        ],
      }),
    );
  });

  it('gives a Manager the months and change, but no target or progress, and never reads the target', async () => {
    totals(0, 0, 0, 0, 500_000, 750_000);
    const res = await service.get(as('MANAGER'), NOW);
    expect(res.months.at(-1)).toEqual({
      month: '2026-12',
      revenuePaise: 750_000,
    });
    expect(res.changePercent).toBe(50);
    expect(res.targetPaise).toBeNull();
    expect(res.progressPercent).toBeNull();
    expect(settings.get).toHaveBeenCalledTimes(1);
  });

  it('gives the Owner the target in paise and the progress against it', async () => {
    totals(0, 0, 0, 0, 0, 12_500_000);
    setting({
      'dashboard.revenueChartMonths': 6,
      'revenue.monthlyTargetRupees': 500_000,
    });
    const res = await service.get(as('BOSS'), NOW);
    expect(settings.get).toHaveBeenCalledWith(
      'revenue.monthlyTargetRupees',
      AGENCY,
    );
    expect(res.targetPaise).toBe(50_000_000);
    expect(Number.isInteger(res.targetPaise)).toBe(true);
    expect(res.progressPercent).toBe(25);
  });

  it('gives the Owner no target or progress when the target is zero', async () => {
    setting({
      'dashboard.revenueChartMonths': 6,
      'revenue.monthlyTargetRupees': 0,
    });
    const res = await service.get(as('BOSS'), NOW);
    expect(res.targetPaise).toBeNull();
    expect(res.progressPercent).toBeNull();
  });

  it('has no change percent when last month had no revenue', async () => {
    totals(0, 0, 0, 0, 0, 900_000);
    const res = await service.get(as('BOSS'), NOW);
    expect(res.changePercent).toBeNull();
  });

  it('shows a fall as a negative percent', async () => {
    totals(0, 0, 0, 0, 500_000, 0);
    const res = await service.get(as('BOSS'), NOW);
    expect(res.changePercent).toBe(-100);
  });

  it('reads an empty month as zero paise, never NaN', async () => {
    totals(null, null, null, null, null, null);
    const res = await service.get(as('BOSS'), NOW);
    expect(res.months.every((m) => m.revenuePaise === 0)).toBe(true);
    expect(res.changePercent).toBeNull();
  });
});
