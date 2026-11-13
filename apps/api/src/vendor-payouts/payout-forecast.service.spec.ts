import { vi } from 'vitest';
import { vendorScope } from '../common/data-scope.js';
import { LIVE_SUBMISSION } from '../common/live-submission.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { PayoutForecastService } from './payout-forecast.service.js';
import { payoutTotals, payoutTotalsByVendor } from './payout-totals.js';

const AGENCY = '00000000-0000-4000-8000-000000000001';
const accounts = { agencyId: AGENCY, id: 'acc1', role: 'ACCOUNTS' as const };
const manager = { agencyId: AGENCY, id: 'mgr1', role: 'MANAGER' as const };
const NOW = new Date('2026-11-13T06:00:00Z');
const d = (day: string) => new Date(`${day}T00:00:00Z`);

function vendor(over: Record<string, unknown> = {}) {
  return {
    id: 'v1',
    code: 5,
    name: 'Acme Staffing',
    payoutKind: 'PERCENT',
    payoutBasisPoints: 833,
    payoutFlatPaise: null,
    payoutDays: 30,
    replacementDays: 90,
    commercialAgreements: [] as object[],
    ...over,
  };
}

function row(
  id: string,
  name: string,
  over: {
    vendor?: object | null;
    joining?: { joiningDate: Date; annualCtcPaise: number | null } | null;
  } = {},
) {
  return {
    id,
    candidate: {
      id: `c-${id}`,
      code: 1,
      name,
      vendor: over.vendor === undefined ? vendor() : over.vendor,
    },
    joining:
      over.joining === undefined
        ? { joiningDate: d('2026-11-01'), annualCtcPaise: 1_000_000 }
        : over.joining,
  };
}

function build(pages: object[][] = [[]]) {
  const findMany = vi.fn();
  for (const p of pages) findMany.mockResolvedValueOnce(p);
  findMany.mockResolvedValue([]);
  const tx = { submission: { findMany } };
  const prisma = {
    $transaction: vi.fn((fn: (t: typeof tx) => unknown) => fn(tx)),
  };
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  return {
    svc: new PayoutForecastService(prisma as unknown as PrismaService),
    findMany,
  };
}

afterEach(() => vi.useRealTimers());

const query = (over: object = {}) => ({ page: 1, pageSize: 20, ...over });

describe('PayoutForecastService.forecast', () => {
  it('reads live Selected placements of in-scope vendors with terms and no live payout, never one query for all', async () => {
    const { svc, findMany } = build();
    await svc.forecast(manager, query());
    const args = findMany.mock.calls[0]![0] as {
      where: { AND: unknown[] };
      take: number;
      orderBy: unknown;
    };
    expect(args.take).toBe(500);
    expect(args.orderBy).toEqual({ id: 'asc' });
    expect(args.where.AND).toEqual([
      LIVE_SUBMISSION,
      { stage: 'SELECTED' },
      {
        candidate: {
          vendor: {
            AND: [
              vendorScope(manager),
              {
                archivedAt: null,
                OR: [
                  { payoutKind: { not: null } },
                  { commercialAgreements: { some: { voidedAt: null } } },
                ],
              },
            ],
          },
        },
      },
      {
        NOT: {
          joining: { vendorPayouts: { some: { status: { not: 'CANCELLED' } } } },
        },
      },
    ]);
  });

  it('adds the vendor and name search filters when given', async () => {
    const { svc, findMany } = build();
    await svc.forecast(accounts, query({ vendorId: 'v1', q: 'dee' }));
    const and = (findMany.mock.calls[0]![0] as { where: { AND: unknown[] } })
      .where.AND;
    const contains = { contains: 'dee', mode: 'insensitive' };
    expect(and.slice(4)).toEqual([
      { candidate: { vendorId: 'v1' } },
      { OR: [{ candidate: { name: contains } }, { candidate: { vendor: { name: contains } } }] },
    ]);
  });

  it('prices a percent payout on the CTC, half up to the paisa, and dates it by the payout days', async () => {
    const { svc } = build([[row('s1', 'Deepa')]]);
    const page = await svc.forecast(accounts, query());
    // 1_000_000 paise CTC * 8.33% = 83_300
    expect(page.items[0]).toMatchObject({
      kind: 'PERCENT',
      basisPoints: 833,
      ctcPaise: 1_000_000,
      expectedPaise: 83_300,
      joiningDate: '2026-11-01',
      expectedDueOn: '2026-12-01',
    });
    expect(page.items[0]?.vendor).toEqual({ id: 'v1', code: 5, name: 'Acme Staffing' });
  });

  it('prices a flat payout at its amount whatever the CTC', async () => {
    const { svc } = build([
      [
        row('s1', 'Deepa', {
          vendor: vendor({ payoutKind: 'FLAT', payoutBasisPoints: null, payoutFlatPaise: 500_000 }),
          joining: { joiningDate: d('2026-11-01'), annualCtcPaise: null },
        }),
      ],
    ]);
    const page = await svc.forecast(accounts, query());
    expect(page.items[0]).toMatchObject({ expectedPaise: 500_000, ctcPaise: null });
    expect(page.totals.unpricedCount).toBe(0);
  });

  it('counts a percent payout with no CTC as unpriced and leaves it out of the expected total', async () => {
    const { svc } = build([
      [
        row('s1', 'Deepa', { joining: { joiningDate: d('2026-11-01'), annualCtcPaise: null } }),
        row('s2', 'Meera'),
      ],
    ]);
    const page = await svc.forecast(accounts, query());
    expect(page.totals).toMatchObject({
      count: 2,
      expectedPaise: 83_300,
      unpricedCount: 1,
    });
  });

  it('prices a placement with no joining on the terms in force today and gives it no due day', async () => {
    const { svc } = build([[row('s1', 'Deepa', { joining: null })]]);
    const page = await svc.forecast(accounts, query());
    expect(page.items[0]).toMatchObject({
      joiningDate: null,
      expectedDueOn: null,
      ctcPaise: null,
      expectedPaise: null,
    });
  });

  it('uses the agreement version in force on the joining day, not the vendor standard terms', async () => {
    const version = {
      id: 'ag1',
      version: 2,
      effectiveFrom: d('2026-10-01'),
      payoutKind: 'FLAT',
      payoutBasisPoints: null,
      payoutFlatPaise: 250_000,
      payoutDays: 45,
      replacementDays: null,
      requireClientPaid: true,
      minSeatDays: null,
    };
    const { svc } = build([
      [row('s1', 'Deepa', { vendor: vendor({ commercialAgreements: [version] }) })],
    ]);
    const page = await svc.forecast(accounts, query());
    expect(page.items[0]).toMatchObject({
      kind: 'FLAT',
      expectedPaise: 250_000,
      expectedDueOn: '2026-12-16',
    });
  });

  it('leaves out a candidate with no vendor and a vendor with no terms or no payout days', async () => {
    const { svc } = build([
      [
        row('s1', 'No vendor', { vendor: null }),
        row('s2', 'No kind', { vendor: vendor({ payoutKind: null }) }),
        row('s3', 'No days', { vendor: vendor({ payoutDays: null }) }),
        row('s4', 'Kept'),
      ],
    ]);
    const page = await svc.forecast(accounts, query());
    expect(page.items.map((i) => i.candidate.name)).toEqual(['Kept']);
    expect(page.total).toBe(1);
  });

  it('orders by earliest due day, undated placements last, then by candidate name and id', async () => {
    const dated = (day: string) => ({
      joiningDate: d(day),
      annualCtcPaise: 1_000_000,
    });
    const { svc } = build([
      [
        row('s1', 'Undated B', { joining: null }),
        row('s2', 'Later', { joining: dated('2026-11-10') }),
        row('s3', 'Undated A', { joining: null }),
        row('s4', 'Zed same day', { joining: dated('2026-11-01') }),
        row('s5', 'Amy same day', { joining: dated('2026-11-01') }),
        row('s7', 'Same name', { joining: dated('2026-11-05') }),
        row('s6', 'Same name', { joining: dated('2026-11-05') }),
      ],
    ]);
    const page = await svc.forecast(accounts, query());
    expect(page.items.map((i) => i.id)).toEqual([
      's5',
      's4',
      's6',
      's7',
      's2',
      's3',
      's1',
    ]);
    expect(page.totals.nextDueOn).toBe('2026-12-01');
  });

  it('has no next due day when nothing has a joining date', async () => {
    const { svc } = build([[row('s1', 'Deepa', { joining: null })]]);
    const page = await svc.forecast(accounts, query());
    expect(page.totals.nextDueOn).toBeNull();
  });

  it('pages after sorting and reports totals over every match', async () => {
    const { svc } = build([
      ['a', 'b', 'c'].map((n, i) =>
        row(`s${i}`, n, { joining: { joiningDate: d(`2026-11-0${i + 1}`), annualCtcPaise: 1_000_000 } }),
      ),
    ]);
    const page = await svc.forecast(accounts, query({ page: 2, pageSize: 2 }));
    expect(page.items.map((i) => i.candidate.name)).toEqual(['c']);
    expect(page.total).toBe(3);
    expect(page.totals.count).toBe(3);
    expect(page.page).toBe(2);
    expect(page.note).toBeTruthy();
  });

  it('keeps reading in id-ordered batches until a short batch, using the last id as the cursor', async () => {
    const full = Array.from({ length: 500 }, (_, i) =>
      row(`s${String(i).padStart(4, '0')}`, `P${i}`),
    );
    const { svc, findMany } = build([full, [row('s9999', 'Last')]]);
    const page = await svc.forecast(accounts, query());
    expect(page.total).toBe(501);
    expect(findMany).toHaveBeenCalledTimes(2);
    expect(findMany.mock.calls[1]![0]).toMatchObject({
      cursor: { id: 's0499' },
      skip: 1,
    });
  });
});

describe('payoutTotals', () => {
  const sum = (a: number, adj: number, paid: number) => ({
    amountPaise: a,
    adjustmentPaise: adj,
    paidPaise: paid,
  });

  it('adds the payments of due and paid rows, owes amount plus adjustments less payments on due ones only', async () => {
    const db = {
      vendorPayout: {
        groupBy: vi.fn().mockResolvedValue([
          { status: 'DUE', _count: { _all: 2 }, _sum: sum(100_000, -10_000, 30_000), _min: { dueOn: d('2026-12-05') } },
          { status: 'PAID', _count: { _all: 3 }, _sum: sum(300_000, 0, 300_000), _min: { dueOn: d('2026-10-01') } },
        ]),
      },
    };
    await expect(payoutTotals(db as never, {})).resolves.toEqual({
      dueCount: 2,
      duePaise: 60_000,
      paidCount: 3,
      paidPaise: 330_000,
      nextDueOn: '2026-12-05',
    });
  });

  it('answers zeros and no next due day when nothing matches', async () => {
    const db = { vendorPayout: { groupBy: vi.fn().mockResolvedValue([]) } };
    await expect(payoutTotals(db as never, {})).resolves.toEqual({
      dueCount: 0,
      duePaise: 0,
      paidCount: 0,
      paidPaise: 0,
      nextDueOn: null,
    });
  });

  it('treats null sums as zero and no min due day as null', async () => {
    const db = {
      vendorPayout: {
        groupBy: vi.fn().mockResolvedValue([
          {
            status: 'DUE',
            _count: { _all: 1 },
            _sum: { amountPaise: null, adjustmentPaise: null, paidPaise: null },
            _min: { dueOn: null },
          },
        ]),
      },
    };
    const out = await payoutTotals(db as never, {});
    expect(out).toMatchObject({ dueCount: 1, duePaise: 0, paidPaise: 0, nextDueOn: null });
  });
});

describe('payoutTotalsByVendor', () => {
  it('reads nothing for no vendors', async () => {
    const db = { vendorPayout: { groupBy: vi.fn() } };
    await expect(payoutTotalsByVendor(db as never, [])).resolves.toEqual(new Map());
    expect(db.vendorPayout.groupBy).not.toHaveBeenCalled();
  });

  it('builds due and paid figures per vendor, a vendor with no payout has no entry', async () => {
    const db = {
      vendorPayout: {
        groupBy: vi.fn().mockResolvedValue([
          { vendorId: 'v1', status: 'DUE', _count: { _all: 2 }, _sum: { amountPaise: 100, adjustmentPaise: -10, paidPaise: 20 } },
          { vendorId: 'v1', status: 'PAID', _count: { _all: 1 }, _sum: { amountPaise: 50, adjustmentPaise: 0, paidPaise: 50 } },
          { vendorId: 'v2', status: 'PAID', _count: { _all: 4 }, _sum: { amountPaise: 1, adjustmentPaise: null, paidPaise: null } },
        ]),
      },
    };
    const out = await payoutTotalsByVendor(db as never, ['v1', 'v2', 'v3']);
    expect(out.get('v1')).toEqual({ dueCount: 2, duePaise: 70, paidCount: 1, paidPaise: 70 });
    expect(out.get('v2')).toEqual({ dueCount: 0, duePaise: 0, paidCount: 4, paidPaise: 0 });
    expect(out.has('v3')).toBe(false);
    expect(db.vendorPayout.groupBy).toHaveBeenCalledWith({
      by: ['vendorId', 'status'],
      where: { vendorId: { in: ['v1', 'v2', 'v3'] }, status: { in: ['DUE', 'PAID'] } },
      _count: { _all: true },
      _sum: { amountPaise: true, adjustmentPaise: true, paidPaise: true },
    });
  });

  it('handles a due row with no sums', async () => {
    const db = {
      vendorPayout: {
        groupBy: vi.fn().mockResolvedValue([
          { vendorId: 'v1', status: 'DUE', _count: { _all: 1 }, _sum: { amountPaise: null, adjustmentPaise: null, paidPaise: null } },
        ]),
      },
    };
    const out = await payoutTotalsByVendor(db as never, ['v1']);
    expect(out.get('v1')).toEqual({ dueCount: 1, duePaise: 0, paidCount: 0, paidPaise: 0 });
  });
});
