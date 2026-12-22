import { Prisma } from '../generated/prisma/client.js';
import {
  receivablesAgingPage,
  type ReceivablesAgingQuery,
} from './receivables-aging.js';

/**
 * Receivables aging (T-860, D-158). The SQL runs in Postgres, so what is pinned here is the SQL text and the values it is
 * sent (scope, agency, filters, the India day, paging) and how the rows it returns are turned into the page and totals.
 */

const AGENCY = '00000000-0000-4000-8000-000000000001';
const ME = '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e';
const CLIENT = '3e5b8c4d-6f70-4b92-9cde-4f5a6b7c8d9e';
const OWNER = { agencyId: AGENCY, id: ME, role: 'BOSS' as const };
const BASE: ReceivablesAgingQuery = { skip: 0, take: 20, today: '2026-10-14' };

type Sent = { sql: string; values: unknown[] };

function setup(results: unknown[][]) {
  const sent: Sent[] = [];
  const queue = [...results];
  const db = {
    $queryRaw: vi.fn((strings: TemplateStringsArray, ...values: unknown[]) => {
      const q = Prisma.sql(strings, ...values);
      sent.push({ sql: q.sql, values: q.values });
      return Promise.resolve(queue.shift() ?? []);
    }),
  };
  return {
    db: db as unknown as Prisma.TransactionClient,
    raw: db.$queryRaw,
    sent,
  };
}

const sum = (over: Record<string, unknown> = {}) => ({
  b0: 0n,
  d0: 0n,
  n0: 0,
  b1: 0n,
  d1: 0n,
  n1: 0,
  b2: 0n,
  d2: 0n,
  n2: 0,
  b3: 0n,
  d3: 0n,
  n3: 0,
  clients: 0,
  ...over,
});

describe('receivablesAgingPage: what is sent to the database', () => {
  it('scopes an Owner to the agency, the issued status, and passes the India day', async () => {
    const { db, sent } = setup([[sum()]]);
    await receivablesAgingPage(db, OWNER, BASE);
    const first = sent[0] as Sent;
    expect(first.sql).toContain(`c."agencyId" = ?`);
    expect(first.sql).toContain(`i."agencyId" = ?`);
    expect(first.sql).toContain(`i."status" = 'ISSUED'`);
    expect(first.sql).toContain(`n."agencyId" = ?`);
    expect(first.sql).toContain(`n."kind" = 'DEBIT' AND n."paidAt" IS NULL`);
    // A note carried onto a later live invoice is owed there, not twice (T-2507).
    expect(first.sql).toMatch(
      /NOT EXISTS \(\s*SELECT 1 FROM "invoice_lines" l\s+WHERE l\."noteId" = n\."id" AND l\."archivedAt" IS NULL\s*\)/,
    );
    expect(first.values).toContain('2026-10-14');
    // c.agencyId, i.agencyId and the debit-note agency: all the caller's agency.
    expect(first.values.filter((v) => v === AGENCY)).toHaveLength(3);
  });

  it('scopes a Manager to the clients they manage, and still to the agency of the invoice', async () => {
    const { db, sent } = setup([[sum()]]);
    await receivablesAgingPage(db, { ...OWNER, role: 'MANAGER' }, BASE);
    const first = sent[0] as Sent;
    expect(first.sql).toContain(`c."managerId" = ?`);
    expect(first.sql).not.toContain(`c."agencyId"`);
    expect(first.sql).toContain(`i."agencyId" = ?`);
    expect(first.values).toContain(ME);
  });

  it.each(['TL', 'RECRUITER'] as const)(
    'gives a %s an empty aging: the scope is FALSE and no page query runs',
    async (role) => {
      const { db, raw, sent } = setup([[sum()]]);
      await expect(
        receivablesAgingPage(db, { ...OWNER, role }, BASE),
      ).resolves.toEqual({
        rows: [],
        total: 0,
        buckets: [
          {
            key: 'D0_30',
            invoiceCount: 0,
            outstandingPaise: 0,
            debitOwedPaise: 0,
          },
          {
            key: 'D31_60',
            invoiceCount: 0,
            outstandingPaise: 0,
            debitOwedPaise: 0,
          },
          {
            key: 'D61_90',
            invoiceCount: 0,
            outstandingPaise: 0,
            debitOwedPaise: 0,
          },
          {
            key: 'D90_PLUS',
            invoiceCount: 0,
            outstandingPaise: 0,
            debitOwedPaise: 0,
          },
        ],
        outstandingPaise: 0,
      });
      expect(sent[0]?.sql).toContain('FALSE');
      expect(raw).toHaveBeenCalledTimes(1);
    },
  );

  it('leaves out a fully settled invoice unless a debit note is unpaid', async () => {
    const { db, sent } = setup([[sum()]]);
    await receivablesAgingPage(db, OWNER, BASE);
    expect(sent[0]?.sql).toContain(
      `(i."settledPaise" < i."totalPaise" OR COALESCE(d."owed", 0) > 0)`,
    );
  });

  it('owes the total less what is settled, plus unpaid debit notes', async () => {
    const { db, sent } = setup([[sum()]]);
    await receivablesAgingPage(db, OWNER, BASE);
    expect(sent[0]?.sql).toContain(
      `(i."totalPaise" - i."settledPaise" + COALESCE(d."owed", 0))::bigint AS "owed"`,
    );
  });

  it('adds the client filter and a literal (non-LIKE) name search only when given', async () => {
    const plain = setup([[sum()]]);
    await receivablesAgingPage(plain.db, OWNER, BASE);
    expect(plain.sent[0]?.sql).not.toContain(`i."clientId" = ?`);
    expect(plain.sent[0]?.sql).not.toContain('POSITION');

    const filtered = setup([[sum()]]);
    await receivablesAgingPage(filtered.db, OWNER, {
      ...BASE,
      clientId: CLIENT,
      q: 'a%b',
    });
    const first = filtered.sent[0] as Sent;
    expect(first.sql).toContain(`AND i."clientId" = ?`);
    expect(first.sql).toContain(`POSITION(LOWER(?`);
    expect(first.sql).not.toContain('LIKE');
    expect(first.values).toContain(CLIENT);
    expect(first.values).toContain('a%b');
  });

  it('names and searches a client by its name now, never the one on an old invoice (T-2508)', async () => {
    const { db, sent } = setup([[sum({ clients: 1 })], []]);
    await receivablesAgingPage(db, OWNER, { ...BASE, q: 'deepa' });
    for (const { sql } of sent) {
      expect(sql).toContain(`c."name" AS "clientName"`);
      expect(sql).toContain(`IN LOWER(c."name")) > 0`);
      expect(sql).not.toContain(`i."clientName"`);
    }
  });

  it('treats an empty search as no search', async () => {
    const { db, sent } = setup([[sum()]]);
    await receivablesAgingPage(db, OWNER, { ...BASE, q: '' });
    expect(sent[0]?.sql).not.toContain('POSITION');
  });

  it('puts a future invoice date in the first bucket and bounds the others by the shared limits', async () => {
    const { db, sent } = setup([[sum()]]);
    await receivablesAgingPage(db, OWNER, BASE);
    const text = sent[0]?.sql ?? '';
    // Bucket 0: no lower bound (negative ages land here); bucket 3: no upper bound.
    expect(text).toContain('(TRUE AND u."age" <= ?');
    expect(text).toContain('(u."age" >= ?');
    expect(text).toContain('AND TRUE)');
    const values = sent[0]?.values ?? [];
    expect(values).toEqual(expect.arrayContaining([30, 31, 60, 61, 90, 91]));
  });

  it('orders the page by what is owed, then name, then id, with the page window', async () => {
    const { db, sent } = setup([[sum({ clients: 2 })], []]);
    await receivablesAgingPage(db, OWNER, { ...BASE, skip: 1, take: 5 });
    const page = sent[1] as Sent;
    expect(page.sql).toContain(`ORDER BY "owed" DESC, "name", u."clientId"`);
    expect(page.sql).toContain('LIMIT ?');
    expect(page.sql).toContain('OFFSET ?');
    expect(page.values.slice(-2)).toEqual([5, 1]);
  });
});

describe('receivablesAgingPage: the page and totals it returns', () => {
  it('sums the buckets, counts clients and converts bigint money', async () => {
    const { db } = setup([
      [
        sum({
          b0: 60000n,
          d0: 59000n,
          n0: 2,
          b1: 20000n,
          n1: 1,
          b3: 10000n,
          n3: 1,
          clients: 2,
        }),
      ],
      [
        {
          clientId: 'c1',
          name: 'Deepa Ltd',
          invoiceCount: 2,
          owed: 70000n,
          debit: 59000n,
          b0: 60000n,
          n0: 2,
          b1: 0n,
          n1: 0,
          b2: 0n,
          n2: 0,
          b3: 10000n,
          n3: 0,
        },
      ],
    ]);
    const out = await receivablesAgingPage(db, OWNER, BASE);
    expect(out.total).toBe(2);
    expect(out.outstandingPaise).toBe(90000);
    expect(out.buckets).toEqual([
      {
        key: 'D0_30',
        invoiceCount: 2,
        outstandingPaise: 60000,
        debitOwedPaise: 59000,
      },
      {
        key: 'D31_60',
        invoiceCount: 1,
        outstandingPaise: 20000,
        debitOwedPaise: 0,
      },
      {
        key: 'D61_90',
        invoiceCount: 0,
        outstandingPaise: 0,
        debitOwedPaise: 0,
      },
      {
        key: 'D90_PLUS',
        invoiceCount: 1,
        outstandingPaise: 10000,
        debitOwedPaise: 0,
      },
    ]);
    expect(out.rows).toEqual([
      {
        client: { id: 'c1', name: 'Deepa Ltd' },
        invoiceCount: 2,
        bucketPaise: [60000, 0, 0, 10000],
        outstandingPaise: 70000,
        debitOwedPaise: 59000,
      },
    ]);
  });

  it('converts a total above the 32-bit range exactly', async () => {
    const big = 3_000_000_000n;
    const { db } = setup([
      [sum({ b2: big, n2: 1, clients: 1 })],
      [
        {
          clientId: 'c1',
          name: 'Deepa Ltd',
          invoiceCount: 1,
          owed: big,
          debit: 0n,
          b0: 0n,
          b1: 0n,
          b2: big,
          b3: 0n,
        },
      ],
    ]);
    const out = await receivablesAgingPage(db, OWNER, BASE);
    expect(out.outstandingPaise).toBe(3_000_000_000);
    expect(out.buckets[2]?.outstandingPaise).toBe(3_000_000_000);
    expect(out.rows[0]?.bucketPaise).toEqual([0, 0, 3_000_000_000, 0]);
    expect(out.rows[0]?.outstandingPaise).toBe(3_000_000_000);
  });

  it('returns totals and buckets but no rows for a page past the end, in one query', async () => {
    const { db, raw } = setup([[sum({ b0: 500n, n0: 1, clients: 2 })]]);
    const out = await receivablesAgingPage(db, OWNER, { ...BASE, skip: 2 });
    expect(out.rows).toEqual([]);
    expect(out.total).toBe(2);
    expect(out.outstandingPaise).toBe(500);
    expect(raw).toHaveBeenCalledTimes(1);
  });

  it('reads an empty sum result as zeros', async () => {
    const { db } = setup([[]]);
    const out = await receivablesAgingPage(db, OWNER, BASE);
    expect(out.total).toBe(0);
    expect(out.outstandingPaise).toBe(0);
    expect(out.rows).toEqual([]);
  });

  it('runs the page query for the first page when there is at least one client', async () => {
    const { db, raw } = setup([[sum({ clients: 1 })], []]);
    await receivablesAgingPage(db, OWNER, BASE);
    expect(raw).toHaveBeenCalledTimes(2);
  });
});
