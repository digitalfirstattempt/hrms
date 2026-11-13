import { AGING_BUCKETS } from '@fa/shared';
import { vi } from 'vitest';
import type { Prisma } from '../generated/prisma/client.js';
import { receivablesAgingPage } from './receivables-aging.js';

const AGENCY = '00000000-0000-4000-8000-000000000001';
const accounts = { agencyId: AGENCY, id: 'acc1', role: 'ACCOUNTS' as const };

/** A summary row with `n<i>` counts and `b<i>` sums for every bucket, zero unless given. */
function summary(filled: Record<number, [number, bigint]> = {}, clients = 0) {
  const row: Record<string, number | bigint> = { clients };
  AGING_BUCKETS.forEach((_, i) => {
    row[`n${i}`] = filled[i]?.[0] ?? 0;
    row[`b${i}`] = filled[i]?.[1] ?? BigInt(0);
  });
  return row;
}

function pageRow(clientId: string, name: string, owed: bigint, perBucket: bigint[]) {
  const row: Record<string, unknown> = { clientId, name, invoiceCount: 2, owed };
  AGING_BUCKETS.forEach((_, i) => {
    row[`b${i}`] = perBucket[i] ?? BigInt(0);
    row[`n${i}`] = 0;
  });
  return row;
}

/** Every bound value and every SQL text fragment of a tagged-template call, nested fragments included. */
function flatten(arg: unknown, out: { text: string[]; values: unknown[] }) {
  if (Array.isArray(arg)) {
    out.text.push(...arg.filter((x): x is string => typeof x === 'string'));
    return;
  }
  if (arg && typeof arg === 'object' && 'values' in arg && 'strings' in arg) {
    const sql = arg as { strings: string[]; values: unknown[] };
    out.text.push(...sql.strings);
    for (const v of sql.values) flatten(v, out);
    return;
  }
  out.values.push(arg);
}
function parts(call: unknown[]) {
  const out = { text: [] as string[], values: [] as unknown[] };
  for (const arg of call) flatten(arg, out);
  return out;
}
const sqlText = (call: unknown[]) => parts(call).text.join('?');
const sqlValues = (call: unknown[]) => JSON.stringify(parts(call).values);

describe('receivablesAgingPage', () => {
  const q = { skip: 0, take: 20, today: '2026-11-13' };

  it('reports bucket counts and sums, and the outstanding total as their sum', async () => {
    const db = {
      $queryRaw: vi
        .fn()
        .mockResolvedValueOnce([summary({ 0: [2, BigInt(100_000)], 2: [1, BigInt(50_000)] }, 2)])
        .mockResolvedValueOnce([pageRow('c1', 'Acme', BigInt(150_000), [BigInt(100_000), BigInt(0), BigInt(50_000)])]),
    };
    const out = await receivablesAgingPage(db as unknown as Prisma.TransactionClient, accounts, q);
    expect(out.total).toBe(2);
    expect(out.outstandingPaise).toBe(150_000);
    expect(out.buckets).toHaveLength(AGING_BUCKETS.length);
    expect(out.buckets[0]).toEqual({ key: AGING_BUCKETS[0]?.key, invoiceCount: 2, outstandingPaise: 100_000 });
    expect(out.buckets[1]).toMatchObject({ invoiceCount: 0, outstandingPaise: 0 });
    expect(out.rows).toEqual([
      {
        client: { id: 'c1', name: 'Acme' },
        invoiceCount: 2,
        bucketPaise: [100_000, 0, 50_000, ...Array(AGING_BUCKETS.length - 3).fill(0)],
        outstandingPaise: 150_000,
      },
    ]);
  });

  it('returns no rows without a second query when the page starts after the last client', async () => {
    const db = { $queryRaw: vi.fn().mockResolvedValue([summary({ 0: [1, BigInt(10)] }, 1)]) };
    const out = await receivablesAgingPage(db as unknown as Prisma.TransactionClient, accounts, {
      ...q,
      skip: 1,
    });
    expect(out.rows).toEqual([]);
    expect(out.total).toBe(1);
    expect(db.$queryRaw).toHaveBeenCalledOnce();
  });

  it('treats a missing summary row as zero clients and zero buckets', async () => {
    const db = { $queryRaw: vi.fn().mockResolvedValue([]) };
    const out = await receivablesAgingPage(db as unknown as Prisma.TransactionClient, accounts, q);
    expect(out).toMatchObject({ rows: [], total: 0, outstandingPaise: 0 });
    expect(out.buckets.every((b) => b.invoiceCount === 0 && b.outstandingPaise === 0)).toBe(true);
  });

  it('filters by client and by a name search only when they are given, always within the caller agency', async () => {
    const plain = { $queryRaw: vi.fn().mockResolvedValue([summary({}, 0)]) };
    await receivablesAgingPage(plain as unknown as Prisma.TransactionClient, accounts, q);
    const plainValues = sqlValues(plain.$queryRaw.mock.calls[0] as unknown[]);
    expect(plainValues).toContain(AGENCY);
    expect(plainValues).not.toContain('Acme');
    const filtered = { $queryRaw: vi.fn().mockResolvedValue([summary({}, 0)]) };
    await receivablesAgingPage(filtered as unknown as Prisma.TransactionClient, accounts, {
      ...q,
      clientId: 'client-77',
      q: 'Acme',
    });
    const values = sqlValues(filtered.$queryRaw.mock.calls[0] as unknown[]);
    expect(values).toContain('client-77');
    expect(values).toContain('Acme');
    expect(values).toContain('2026-11-13');
  });

  it('pages in the database with the given take and skip, largest owed first', async () => {
    const db = {
      $queryRaw: vi
        .fn()
        .mockResolvedValueOnce([summary({}, 50)])
        .mockResolvedValueOnce([]),
    };
    await receivablesAgingPage(db as unknown as Prisma.TransactionClient, accounts, {
      ...q,
      skip: 20,
      take: 10,
    });
    const call = db.$queryRaw.mock.calls[1] as unknown[];
    expect(sqlText(call)).toContain('ORDER BY "owed" DESC');
    expect(sqlValues(call)).toContain('10');
    expect(sqlValues(call)).toContain('20');
  });
});
