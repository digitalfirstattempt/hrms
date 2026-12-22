import { toDbDate } from '../common/date-only.js';
import { FINANCE_REPORTS } from './finance-reports.js';
import type { ReportFilters } from './report-defs.js';
import type { Caller, Db } from './report-metrics.js';

const owner: Caller = {
  agencyId: '00000000-0000-4000-8000-000000000001',
  id: 'u1',
  role: 'BOSS',
  reportsToId: null,
};
const manager: Caller = {
  agencyId: '00000000-0000-4000-8000-000000000001',
  id: 'm1',
  role: 'MANAGER',
  reportsToId: null,
};
const FILTERS: ReportFilters = { from: '2026-10-01', to: '2026-10-31' };
const PAGE = { skip: 0, take: 20 };

/** JSON of a where clause, so a test can look for a scope or filter inside it. */
const json = (value: unknown) => JSON.stringify(value);

function billingDb() {
  return {
    client: {
      count: vi.fn().mockResolvedValue(2),
      findMany: vi.fn().mockResolvedValue([
        { id: 'c1', code: 7, name: 'Acme' },
        { id: 'c2', code: 120, name: 'Zenith' },
      ]),
    },
    invoice: {
      aggregate: vi.fn().mockResolvedValue({
        _count: 3,
        _sum: { totalPaise: 100000, settledPaise: 40000 },
      }),
    },
    payment: {
      aggregate: vi.fn().mockResolvedValue({
        _sum: { amountPaise: 30000, tdsPaise: 10000 },
      }),
    },
  };
}

describe('CLIENT_BILLING report', () => {
  const report = FINANCE_REPORTS.CLIENT_BILLING;

  it('has money columns for the amounts and a count for invoices', () => {
    expect(report.columns.map((c) => [c.key, c.format])).toEqual([
      ['client', 'TEXT'],
      ['code', 'CODE'],
      ['invoices', 'COUNT'],
      ['invoiced', 'MONEY'],
      ['collected', 'MONEY'],
      ['tds', 'MONEY'],
      ['credits', 'MONEY'],
      ['outstanding', 'MONEY'],
    ]);
  });

  it('writes one row per client with padded code and paise cells, and a whole-set totals row', async () => {
    const db = billingDb();
    const body = await report.run(
      db as unknown as Db,
      owner,
      FILTERS,
      PAGE,
      '2026-10-15',
    );
    expect(body.total).toBe(2);
    expect(body.rows.map((r) => r.id)).toEqual(['c1', 'c2']);
    // Outstanding is invoiced less settled (cash and TDS), as the invoice list has it.
    expect(body.rows[0].cells).toEqual([
      'Acme',
      'CLI-0007',
      3,
      100000,
      30000,
      10000,
      0,
      60000,
    ]);
    expect(body.rows[1].cells[1]).toBe('CLI-0120');
    expect(body.totals).toEqual([
      'Total',
      null,
      3,
      100000,
      30000,
      10000,
      0,
      60000,
    ]);
    expect(body.totals).toHaveLength(report.columns.length);
    // Two rows and the totals row.
    expect(db.invoice.aggregate).toHaveBeenCalledTimes(3);
  });

  it('counts the totals over every matching client, not the page', async () => {
    const db = billingDb();
    await report.run(db as unknown as Db, owner, FILTERS, PAGE, '2026-10-15');
    const totalsWhere = json(db.invoice.aggregate.mock.calls[2][0]);
    expect(totalsWhere).toContain('"client":');
    expect(totalsWhere).not.toContain('"clientId"');
    expect(json(db.invoice.aggregate.mock.calls[0][0])).toContain(
      '"clientId":"c1"',
    );
  });

  it('only counts issued invoices and live payments in the window', async () => {
    const db = billingDb();
    await report.run(db as unknown as Db, owner, FILTERS, PAGE, '2026-10-15');
    const inv = json(db.invoice.aggregate.mock.calls[0][0]);
    expect(inv).toContain('"status":"ISSUED"');
    expect(inv).toContain(toDbDate('2026-10-01').toISOString());
    expect(inv).toContain(toDbDate('2026-10-31').toISOString());
    expect(json(db.payment.aggregate.mock.calls[0][0])).toContain(
      '"archivedAt":null',
    );
  });

  it('shows zero money when a client has no payments', async () => {
    const db = billingDb();
    db.payment.aggregate.mockResolvedValue({
      _sum: { amountPaise: null, tdsPaise: null },
    });
    db.invoice.aggregate.mockResolvedValue({
      _count: 1,
      _sum: { totalPaise: 5000, settledPaise: null },
    });
    const body = await report.run(
      db as unknown as Db,
      owner,
      FILTERS,
      PAGE,
      '2026-10-15',
    );
    expect(body.rows[0].cells.slice(2)).toEqual([1, 5000, 0, 0, 0, 5000]);
  });

  it('shows what credit notes and write-offs settled, so invoiced less the three equals outstanding (T-2508)', async () => {
    const db = billingDb();
    // Settled 40,000 of 100,000: 25,000 cash, 5,000 TDS, and 10,000 by a credit note and a write-off.
    db.payment.aggregate.mockResolvedValue({
      _sum: { amountPaise: 25000, tdsPaise: 5000 },
    });
    const body = await report.run(
      db as unknown as Db,
      owner,
      FILTERS,
      PAGE,
      '2026-10-15',
    );
    for (const cells of [body.rows[0].cells, body.totals]) {
      const [invoiced, collected, tds, credits, outstanding] = cells
        .slice(3)
        .map(Number);
      expect(credits).toBe(10000);
      expect(invoiced - collected - tds - credits).toBe(outstanding);
    }
  });

  it('names the columns by what they hold: with GST, on these invoices, today', () => {
    expect(report.columns.slice(3).map((c) => c.label)).toEqual([
      'Invoiced (incl. GST)',
      'Collected on these',
      'TDS',
      'Write-offs and credits',
      'Outstanding today',
    ]);
  });

  it('narrows clients by the name search and by the caller scope', async () => {
    const db = billingDb();
    await report.run(
      db as unknown as Db,
      manager,
      { ...FILTERS, q: 'acm' },
      PAGE,
      '2026-10-15',
    );
    const where = json(db.client.findMany.mock.calls[0][0]);
    expect(where).toContain('"managerId":"m1"');
    expect(where).toContain('"contains":"acm"');
    // The scope reaches the invoice and payment sums too.
    expect(json(db.invoice.aggregate.mock.calls[0][0])).toContain(
      '"managerId":"m1"',
    );
    expect(json(db.payment.aggregate.mock.calls[0][0])).toContain(
      '"managerId":"m1"',
    );
  });

  it('count asks the database for the matching clients only', async () => {
    const db = billingDb();
    db.client.count.mockResolvedValue(9);
    await expect(
      report.count(db as unknown as Db, owner, FILTERS),
    ).resolves.toBe(9);
    expect(db.client.findMany).not.toHaveBeenCalled();
  });

  it('passes the page to the client query', async () => {
    const db = billingDb();
    await report.run(
      db as unknown as Db,
      owner,
      FILTERS,
      { skip: 40, take: 10 },
      '2026-10-15',
    );
    expect(db.client.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ skip: 40, take: 10 }),
    );
  });
});

type Group = {
  category: string;
  spentOn: Date;
  status: string;
  _count: { _all: number };
  _sum: { amountPaise: number | null };
};
const group = (
  day: string,
  category: string,
  status: string,
  count: number,
  amount: number | null,
): Group => ({
  category,
  spentOn: toDbDate(day),
  status,
  _count: { _all: count },
  _sum: { amountPaise: amount },
});

function expenseDb(groups: Group[]) {
  return { expense: { groupBy: vi.fn().mockResolvedValue(groups) } };
}

describe('EXPENSES report', () => {
  const report = FINANCE_REPORTS.EXPENSES;
  const WIDE = { from: '2026-09-01', to: '2026-10-31' };
  const GROUPS = [
    group('2026-09-03', 'TRAVEL', 'APPROVED', 2, 1000),
    group('2026-09-20', 'TRAVEL', 'PENDING', 1, 500),
    group('2026-09-21', 'TRAVEL', 'APPROVED', 1, 250),
    group('2026-10-02', 'RENT', 'APPROVED', 1, 9000),
    group('2026-10-05', 'FOOD', 'PENDING', 3, null),
  ];

  it('folds days into month and category rows, newest month first, categories in list order', async () => {
    const db = expenseDb(GROUPS);
    const body = await report.run(
      db as unknown as Db,
      owner,
      WIDE,
      PAGE,
      '2026-10-15',
    );
    expect(body.rows.map((r) => r.id)).toEqual([
      '2026-10:FOOD',
      '2026-10:RENT',
      '2026-09:TRAVEL',
    ]);
    expect(body.rows.map((r) => r.cells)).toEqual([
      ['Oct 2026', 'Food', 3, 0, 0, 0],
      ['Oct 2026', 'Rent', 1, 9000, 0, 9000],
      ['Sep 2026', 'Travel', 4, 1250, 500, 1750],
    ]);
    expect(body.total).toBe(3);
  });

  it('totals approved plus pending over every row, not only the page', async () => {
    const db = expenseDb(GROUPS);
    const body = await report.run(
      db as unknown as Db,
      owner,
      WIDE,
      { skip: 0, take: 1 },
      '2026-10-15',
    );
    expect(body.rows).toHaveLength(1);
    expect(body.total).toBe(3);
    expect(body.totals).toEqual(['Total', null, 8, 10250, 500, 10750]);
    expect(body.totals).toHaveLength(report.columns.length);
  });

  it('pages in memory with skip and take', async () => {
    const db = expenseDb(GROUPS);
    const body = await report.run(
      db as unknown as Db,
      owner,
      WIDE,
      { skip: 2, take: 5 },
      '2026-10-15',
    );
    expect(body.rows.map((r) => r.id)).toEqual(['2026-09:TRAVEL']);
  });

  it('returns only the totals row with zeros when nothing was spent', async () => {
    const db = expenseDb([]);
    const body = await report.run(
      db as unknown as Db,
      owner,
      FILTERS,
      PAGE,
      '2026-10-15',
    );
    expect(body.rows).toEqual([]);
    expect(body.total).toBe(0);
    expect(body.totals).toEqual(['Total', null, 0, 0, 0, 0]);
  });

  it('count is the number of month and category rows', async () => {
    const db = expenseDb(GROUPS);
    await expect(
      report.count(db as unknown as Db, owner, FILTERS),
    ).resolves.toBe(3);
  });

  it('leaves out rejected and archived expenses and scopes a Manager to their team', async () => {
    const db = expenseDb([]);
    await report.run(db as unknown as Db, manager, FILTERS, PAGE, '2026-10-15');
    const where = json(db.expense.groupBy.mock.calls[0][0]);
    expect(where).toContain('"archivedAt":null');
    expect(where).toContain('"status":{"not":"REJECTED"}');
    expect(where).toContain('submittedBy');
  });

  it('filters by a known category and the title search, and ignores an unknown category', async () => {
    const db = expenseDb([]);
    await report.run(
      db as unknown as Db,
      owner,
      { ...FILTERS, status: 'RENT', q: 'office' },
      PAGE,
      '2026-10-15',
    );
    const where = json(db.expense.groupBy.mock.calls[0][0]);
    expect(where).toContain('"category":"RENT"');
    // The Expenses page's own search: the title or the notes (T-2508).
    expect(where).toContain('"notes":{"contains":"office"');
    expect(where).toContain('"title":{"contains":"office"');

    const other = expenseDb([]);
    await report.run(
      other as unknown as Db,
      owner,
      { ...FILTERS, status: 'BOGUS' },
      PAGE,
      '2026-10-15',
    );
    expect(json(other.expense.groupBy.mock.calls[0][0])).not.toContain(
      '"category":"',
    );
  });
});
