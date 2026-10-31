import { INVOICE_STANDINGS, type InvoiceStanding } from '@fa/shared';
import type { Prisma } from '../generated/prisma/client.js';
import { standingOf } from './gst.js';
import {
  invoiceTotals,
  owingWhere,
  standingWhere,
  totalsArgs,
  totalsOf,
} from './invoice-totals.js';

const TODAY = '2026-10-13';

/** What Prisma's `fields.totalPaise` is: a reference to the row's own column. */
type FieldRef = { ref: 'totalPaise' };
const TOTAL_REF: FieldRef = { ref: 'totalPaise' };
const fields = { totalPaise: TOTAL_REF } as unknown as Prisma.InvoiceFieldRefs;

type Row = {
  status: 'ISSUED' | 'VOID';
  totalPaise: number;
  settledPaise: number;
  dueDate: string;
};

const isRef = (v: unknown): v is FieldRef =>
  typeof v === 'object' && v !== null && 'ref' in v;

/**
 * A tiny Prisma `where` interpreter for the shapes `standingWhere` produces (equality, `equals`,
 * `lt`, `gt`, `gte` (on dates and on settled), a field reference as the right-hand side). It throws on any other key, so a new
 * shape in `standingWhere` makes this spec fail loudly instead of passing by accident.
 */
function matches(row: Row, where: Prisma.InvoiceWhereInput): boolean {
  return Object.entries(where).every(([key, cond]) => {
    if (typeof cond === 'string' || typeof cond === 'number') {
      return (row as Record<string, unknown>)[key] === cond;
    }
    if (key === 'dueDate') {
      const c = cond as { lt?: Date; gte?: Date };
      const day = row.dueDate;
      const iso = (d: Date) => d.toISOString().slice(0, 10);
      if (Object.keys(c).some((k) => k !== 'lt' && k !== 'gte')) {
        throw new Error(`Unhandled dueDate condition ${JSON.stringify(c)}`);
      }
      if (c.lt && !(day < iso(c.lt))) return false;
      if (c.gte && !(day >= iso(c.gte))) return false;
      return true;
    }
    const c = cond as Record<string, unknown>;
    const settled = row.settledPaise;
    const value = (v: unknown) => (isRef(v) ? row.totalPaise : (v as number));
    for (const [op, rhs] of Object.entries(c)) {
      const r = value(rhs);
      if (op === 'equals' && settled !== r) return false;
      else if (op === 'gte' && !(settled >= r)) return false;
      else if (op === 'lt' && !(settled < r)) return false;
      else if (op === 'gt' && !(settled > r)) return false;
      else if (!['equals', 'lt', 'gt', 'gte'].includes(op)) {
        throw new Error(`Unhandled operator ${op}`);
      }
    }
    return true;
  });
}

const standingsMatching = (row: Row): InvoiceStanding[] =>
  INVOICE_STANDINGS.filter((s) =>
    matches(row, standingWhere(s, TODAY, fields)),
  );

describe('standingWhere', () => {
  it('compares settled with the total column by field reference, not by a number', () => {
    expect(standingWhere('PAID', TODAY, fields)).toEqual({
      status: 'ISSUED',
      settledPaise: { gte: TOTAL_REF },
    });
    expect(standingWhere('OVERDUE', TODAY, fields)).toMatchObject({
      settledPaise: { lt: TOTAL_REF },
    });
    expect(standingWhere('PART_PAID', TODAY, fields)).toMatchObject({
      settledPaise: { gt: 0, lt: TOTAL_REF },
    });
  });

  it('turns today into a database date (midnight UTC of the India day)', () => {
    expect(standingWhere('OVERDUE', TODAY, fields)).toMatchObject({
      dueDate: { lt: new Date('2026-10-13T00:00:00.000Z') },
    });
    expect(standingWhere('OPEN', TODAY, fields)).toMatchObject({
      dueDate: { gte: new Date('2026-10-13T00:00:00.000Z') },
    });
  });

  it('leaves void invoices to VOID only, whatever was paid', () => {
    expect(standingWhere('VOID', TODAY, fields)).toEqual({ status: 'VOID' });
    for (const s of INVOICE_STANDINGS.filter((s) => s !== 'VOID')) {
      expect(standingWhere(s, TODAY, fields)).toMatchObject({
        status: 'ISSUED',
      });
    }
  });
});

describe('standingWhere agrees with standingOf', () => {
  const DAYS = ['2026-10-12', TODAY, '2026-10-14']; // yesterday, today, tomorrow
  const TOTAL = 118_000;
  const SETTLED = [0, 1, TOTAL - 1, TOTAL, TOTAL + 1]; // TOTAL + 1: over-settled
  const rows: Row[] = [];
  for (const status of ['ISSUED', 'VOID'] as const) {
    for (const dueDate of DAYS) {
      for (const settledPaise of SETTLED) {
        rows.push({ status, totalPaise: TOTAL, settledPaise, dueDate });
      }
    }
  }

  it.each(rows)('%j is in exactly the one list standingOf names', (row) => {
    const expected = standingOf(row, TODAY);
    expect(standingsMatching(row)).toEqual([expected]);
  });

  it('an invoice due today is not overdue until tomorrow (both agree on the boundary)', () => {
    const row: Row = {
      status: 'ISSUED',
      totalPaise: TOTAL,
      settledPaise: 0,
      dueDate: TODAY,
    };
    expect(standingOf(row, TODAY)).toBe('OPEN');
    expect(standingsMatching(row)).toEqual(['OPEN']);
    expect(standingOf(row, '2026-10-14')).toBe('OVERDUE');
    const tomorrow = INVOICE_STANDINGS.filter((s) =>
      matches(row, standingWhere(s, '2026-10-14', fields)),
    );
    expect(tomorrow).toEqual(['OVERDUE']);
  });

  it('a part-paid invoice past its due date is overdue, never part paid', () => {
    const row: Row = {
      status: 'ISSUED',
      totalPaise: TOTAL,
      settledPaise: 1,
      dueDate: '2026-10-12',
    };
    expect(standingOf(row, TODAY)).toBe('OVERDUE');
    expect(standingsMatching(row)).toEqual(['OVERDUE']);
  });

  it('a fully paid invoice past its due date is paid, never overdue', () => {
    const row: Row = {
      status: 'ISSUED',
      totalPaise: TOTAL,
      settledPaise: TOTAL,
      dueDate: '2026-01-01',
    };
    expect(standingOf(row, TODAY)).toBe('PAID');
    expect(standingsMatching(row)).toEqual(['PAID']);
  });
});

describe('standingWhere on an over-settled invoice', () => {
  // The database CHECK keeps settled <= total, but the two definitions must not depend on it.
  it.each(['2026-01-01', TODAY, '2026-12-31'])(
    'settled above the total (due %s) is paid in both, never overdue, part paid or open',
    (dueDate) => {
      const row: Row = {
        status: 'ISSUED',
        totalPaise: 118_000,
        settledPaise: 118_001,
        dueDate,
      };
      expect(standingOf(row, TODAY)).toBe('PAID');
      expect(standingsMatching(row)).toEqual(['PAID']);
    },
  );
});

describe('totalsOf', () => {
  it('invoiced is the sum of totals, outstanding is invoiced less settled', () => {
    expect(totalsOf({ totalPaise: 1_000_000, settledPaise: 250_000 })).toEqual({
      invoicedPaise: 1_000_000,
      outstandingPaise: 750_000,
    });
  });

  it('is zero for no invoices (the aggregate sums are null)', () => {
    expect(totalsOf({ totalPaise: null, settledPaise: null })).toEqual({
      invoicedPaise: 0,
      outstandingPaise: 0,
    });
  });

  it('treats a null settled sum as nothing settled', () => {
    expect(totalsOf({ totalPaise: 5_000, settledPaise: null })).toEqual({
      invoicedPaise: 5_000,
      outstandingPaise: 5_000,
    });
  });

  it('is nothing outstanding when everything is settled', () => {
    expect(totalsOf({ totalPaise: 5_000, settledPaise: 5_000 })).toEqual({
      invoicedPaise: 5_000,
      outstandingPaise: 0,
    });
  });

  it('may pass MAX_INVOICE_PAISE over many invoices: it is a sum, not a single cell', () => {
    const big = 2_147_483_647 * 3;
    expect(totalsOf({ totalPaise: big, settledPaise: 0 }).invoicedPaise).toBe(
      big,
    );
  });
});

describe('totalsArgs', () => {
  it("ANDs the caller's where with ISSUED, so a void invoice never counts", () => {
    const where = { client: { managerId: 'm' } };
    expect(totalsArgs(where)).toEqual({
      where: { AND: [where, { status: 'ISSUED' }] },
      _sum: { totalPaise: true, settledPaise: true },
    });
  });

  it('keeps an empty (Owner) where inside AND, where it matches every row', () => {
    const args = totalsArgs({});
    expect(args.where.AND[0]).toEqual({});
    expect(args.where.AND[1]).toEqual({ status: 'ISSUED' });
  });

  it('never puts the caller scope inside an OR', () => {
    expect(JSON.stringify(totalsArgs({ clientId: 'c' }))).not.toContain('OR');
  });
});

describe('invoiceTotals', () => {
  it('runs the aggregate from totalsArgs and folds it with totalsOf', async () => {
    const aggregate = vi.fn().mockResolvedValue({
      _sum: { totalPaise: 2_360_000, settledPaise: 1_000_000 },
    });
    const where = { clientId: 'c' };
    const result = await invoiceTotals(
      { invoice: { aggregate } } as never,
      where,
    );
    expect(aggregate).toHaveBeenCalledWith(totalsArgs(where));
    expect(result).toEqual({
      invoicedPaise: 2_360_000,
      outstandingPaise: 1_360_000,
    });
  });

  it('is zero when nothing matches', async () => {
    const aggregate = vi
      .fn()
      .mockResolvedValue({ _sum: { totalPaise: null, settledPaise: null } });
    await expect(
      invoiceTotals({ invoice: { aggregate } } as never, {}),
    ).resolves.toEqual({ invoicedPaise: 0, outstandingPaise: 0 });
  });
});

describe('owingWhere', () => {
  it('is an issued invoice whose settled amount is below its total, by field reference', () => {
    expect(owingWhere(fields)).toEqual({
      status: 'ISSUED',
      settledPaise: { lt: TOTAL_REF },
    });
  });
});
