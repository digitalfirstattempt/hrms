import type { Prisma } from '../generated/prisma/client.js';
import { fundingShortages } from './funding-alert.js';
import { payrollFundingCtes } from './payroll-funding-sql.js';

const AGENCY = '00000000-0000-4000-8000-0000000000aa';
const boss = { id: 'boss', role: 'BOSS' as const, reportsToId: null, agencyId: AGENCY };

describe('fundingShortages', () => {
  const ctx = { today: '2026-10-05', payoutDay: 7, alertDays: 33 };

  function db(rowsByCall: unknown[][]) {
    const queue = [...rowsByCall];
    return { $queryRaw: vi.fn(async () => queue.shift() ?? []) };
  }

  it('asks nothing when no month has its payout day inside the window', async () => {
    const d = db([]);
    const out = await fundingShortages(d as unknown as Prisma.TransactionClient, boss, { today: '2026-10-01', payoutDay: 7, alertDays: 2 });
    expect(out).toEqual({ total: 0, items: [] });
    expect(d.$queryRaw).not.toHaveBeenCalled();
  });

  it('runs one query per month in the window, adds the counts and lists the soonest payouts first up to the limit', async () => {
    const d = db([
      [{ clientId: 'c1', clientName: 'Acme', total: 2 }, { clientId: 'c2', clientName: 'Beta', total: 2 }],
      [{ clientId: 'c3', clientName: 'Core', total: 1 }],
    ]);
    const out = await fundingShortages(d as unknown as Prisma.TransactionClient, boss, ctx, 2);
    expect(d.$queryRaw).toHaveBeenCalledTimes(2);
    expect(out.total).toBe(3);
    expect(out.items.map((i) => [i.clientId, i.month])).toEqual([['c1', '2026-09'], ['c2', '2026-09']]);
    expect(out.items[0].payoutOn).toBe('2026-10-07');
    expect(out.items[0]).not.toHaveProperty('total');
  });

  it('keeps counting past the list limit and counts zero for a month with no shortage', async () => {
    const d = db([[{ clientId: 'c1', clientName: 'Acme', total: 5 }], []]);
    const out = await fundingShortages(d as unknown as Prisma.TransactionClient, boss, ctx, 1);
    expect(out.total).toBe(5);
    expect(out.items).toHaveLength(1);
  });
});

describe('payrollFundingCtes', () => {
  const base = { month: '2026-09', today: '2026-10-05', payoutDay: 7 };

  it('binds the month, the agency and the dates as parameters, never as text', () => {
    const sql = payrollFundingCtes(boss, base);
    expect(sql.values).toContain(AGENCY);
    expect(sql.sql).not.toContain(AGENCY);
    expect(sql.sql).not.toContain('2026-09');
  });

  it('adds the client and the name search only when asked, the name as an escaped contains pattern', () => {
    const plain = payrollFundingCtes(boss, base);
    const filtered = payrollFundingCtes(boss, { ...base, clientId: 'c1', q: '100%' });
    expect(plain.sql).not.toContain('ILIKE');
    expect(plain.values).not.toContain('c1');
    expect(filtered.sql).toContain('ILIKE');
    expect(filtered.values).toContain('c1');
    expect(filtered.values.some((v: unknown) => typeof v === 'string' && v.includes('100') && v.includes('%'))).toBe(true);
  });

  it('a Manager is bound to their own clients through the scope parameters', () => {
    const mgr = payrollFundingCtes({ id: 'mgr', role: 'MANAGER', reportsToId: 'boss', agencyId: AGENCY }, base);
    expect(mgr.values).toContain('mgr');
  });
});
