import { vi } from 'vitest';
import { billingDisputes } from './billing-disputes-report.js';
import type { Db } from './report-metrics.js';

vi.mock('../billing-disputes/dispute-totals.js', () => ({
  disputeBase: vi.fn((_user: unknown, f: object) => ({ base: f })),
  disputesRecordedBetween: vi.fn((from: string, to: string) => ({ from, to })),
  disputeTotals: vi.fn(),
  noteTotalsDatedBetween: vi.fn(),
}));
import {
  disputeBase,
  disputesRecordedBetween,
  disputeTotals,
  noteTotalsDatedBetween,
} from '../billing-disputes/dispute-totals.js';

const AGENCY = '00000000-0000-4000-8000-000000000001';
const accounts = {
  agencyId: AGENCY,
  id: 'acc1',
  role: 'ACCOUNTS' as const,
  reportsToId: null,
};
const f = { from: '2026-10-01', to: '2026-10-31' };

function build(groups: object[] = [], groupCount = 0) {
  const db = {
    $queryRaw: vi
      .fn()
      .mockResolvedValueOnce(groups)
      .mockResolvedValueOnce([{ groups: groupCount }]),
  };
  vi.mocked(disputeTotals).mockResolvedValue({
    count: 3,
    contestedPaise: 900,
    creditedPaise: 300,
    debitedPaise: 50,
    upheldPaise: 400,
  } as never);
  vi.mocked(noteTotalsDatedBetween).mockResolvedValue({
    creditedPaise: 250,
    debitedPaise: 20,
  } as never);
  return db;
}

describe('billingDisputes report', () => {
  it('shows each client month as a row with money as paise, a month label and the notes raised', async () => {
    const db = build(
      [
        {
          clientId: 'c1',
          code: 7,
          name: 'Acme',
          month: '2026-10',
          disputes: 2,
          contested: BigInt(500),
          credited: BigInt(200),
          debited: BigInt(0),
          upheld: BigInt(300),
          creditedByNote: BigInt(150),
          debitedByNote: BigInt(20),
          notes: 'CN/26-27/0001, DN/26-27/0001',
        },
        {
          clientId: 'c2',
          code: 12,
          name: 'Beta',
          month: '2026-09',
          disputes: 0,
          contested: BigInt(0),
          credited: BigInt(0),
          debited: BigInt(0),
          upheld: BigInt(0),
          creditedByNote: BigInt(100),
          debitedByNote: BigInt(0),
          notes: null,
        },
      ],
      2,
    );
    const body = await billingDisputes.run(db as unknown as Db, accounts, f, { skip: 0, take: 20 }, '2026-11-13');
    expect(body.total).toBe(2);
    expect(body.rows[0]).toEqual({
      id: 'c1:2026-10',
      cells: ['Acme', 'CLI-0007', 'October 2026', 2, 500, 200, 0, 300, 150, 20, 'CN/26-27/0001, DN/26-27/0001'],
    });
    expect(body.rows[1]?.cells[1]).toBe('CLI-0012');
    expect(body.rows[1]?.cells.at(-1)).toBeNull();
  });

  it('takes the totals row from the shared dispute totals and the note-month totals', async () => {
    const db = build();
    const body = await billingDisputes.run(db as unknown as Db, accounts, { ...f, q: 'late fee' }, { skip: 0, take: 20 }, '2026-11-13');
    expect(body.totals).toEqual(['Total', null, null, 3, 900, 300, 50, 400, 250, 20, null]);
    expect(disputeBase).toHaveBeenCalledWith(accounts, { q: 'late fee' });
    expect(disputesRecordedBetween).toHaveBeenCalledWith('2026-10-01', '2026-10-31');
    expect(noteTotalsDatedBetween).toHaveBeenCalledWith(db, { base: { q: 'late fee' } }, '2026-10-01', '2026-10-31');
  });

  it('pages in the database and adds the search to the SQL only when given', async () => {
    const db = build();
    await billingDisputes.run(db as unknown as Db, accounts, { ...f, q: 'zz' }, { skip: 40, take: 20 }, '2026-11-13');
    const sql = (db.$queryRaw.mock.calls[0] as unknown[]).flat().join('|');
    expect(JSON.stringify(db.$queryRaw.mock.calls[0])).toContain('LIMIT');
    expect(db.$queryRaw.mock.calls[0]).toBeDefined();
    expect(sql.length).toBeGreaterThan(0);
    const values = JSON.stringify(
      (db.$queryRaw.mock.calls[0] as unknown[]).slice(1),
    );
    expect(values).toContain('zz');
    expect(values).toContain('40');
    const plain = build();
    await billingDisputes.run(plain as unknown as Db, accounts, f, { skip: 0, take: 20 }, '2026-11-13');
    expect(JSON.stringify((plain.$queryRaw.mock.calls[0] as unknown[]).slice(1))).not.toContain('zz');
  });

  it('counts the client-month groups with the same filters', async () => {
    const db = {
      $queryRaw: vi.fn().mockResolvedValue([{ groups: 7 }]),
    };
    await expect(billingDisputes.count(db as unknown as Db, accounts, f)).resolves.toBe(7);
  });
});
