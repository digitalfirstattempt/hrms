import { AGING_BUCKETS } from '@fa/shared';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { invoiceClientSql } from '../common/data-scope.js';
import { Prisma } from '../generated/prisma/client.js';
import type {
  AgingBucketTotal,
  ReceivablesAgingRow,
} from './dto/receivables-aging.response.js';

type Caller = Pick<SessionUser, 'id' | 'role' | 'agencyId'>;

export type ReceivablesAgingQuery = {
  clientId?: string;
  q?: string;
  skip: number;
  take: number;
  /** `YYYY-MM-DD`, India. */
  today: string;
};

/** The issued invoices that still owe money, an unpaid debit note included (D-972, `UNPAID_DEBIT_NOTE`), over the caller's clients (`invoiceClientSql`), as `i` with its age in days. The client's name is its name now, as on every other screen, never one printed on an old invoice (T-2508). */
function unpaid(caller: Caller, query: ReceivablesAgingQuery): Prisma.Sql {
  const client = query.clientId
    ? Prisma.sql`AND i."clientId" = ${query.clientId}`
    : Prisma.empty;
  const search = query.q
    ? Prisma.sql`AND POSITION(LOWER(${query.q}) IN LOWER(c."name")) > 0`
    : Prisma.empty;
  return Prisma.sql`
    SELECT i."clientId", c."name" AS "clientName",
      COALESCE(d."owed", 0)::bigint AS "debit",
      (i."totalPaise" - i."settledPaise" + COALESCE(d."owed", 0))::bigint AS "owed",
      (${query.today}::date - i."invoiceDate") AS "age"
    FROM "invoices" i
    JOIN "clients" c ON c."id" = i."clientId"
    LEFT JOIN LATERAL (
      SELECT SUM(n."totalPaise")::bigint AS "owed"
      FROM "invoice_notes" n
      WHERE n."invoiceId" = i."id" AND n."agencyId" = ${caller.agencyId}
        AND n."kind" = 'DEBIT' AND n."paidAt" IS NULL
        AND NOT EXISTS (
          SELECT 1 FROM "invoice_lines" l
          WHERE l."noteId" = n."id" AND l."archivedAt" IS NULL
        )
    ) d ON TRUE
    WHERE ${invoiceClientSql(caller)}
      AND i."agencyId" = ${caller.agencyId}
      AND i."status" = 'ISSUED'
      AND (i."settledPaise" < i."totalPaise" OR COALESCE(d."owed", 0) > 0)
      ${client} ${search}`;
}

/** `SUM` of what is owed by invoices in bucket `index`: a future invoice date counts in the first bucket. */
function inBucket(index: number): Prisma.Sql {
  const { from, to } = AGING_BUCKETS[index] as {
    from: number;
    to: number | null;
  };
  const low = index === 0 ? Prisma.sql`TRUE` : Prisma.sql`u."age" >= ${from}`;
  const high = to === null ? Prisma.sql`TRUE` : Prisma.sql`u."age" <= ${to}`;
  return Prisma.sql`(${low} AND ${high})`;
}

const bucketColumns = Prisma.join(
  AGING_BUCKETS.map(
    (_, i) =>
      Prisma.sql`COALESCE(SUM(u."owed") FILTER (WHERE ${inBucket(i)}), 0)::bigint AS ${Prisma.raw(`"b${i}"`)},
        COALESCE(SUM(u."debit") FILTER (WHERE ${inBucket(i)}), 0)::bigint AS ${Prisma.raw(`"d${i}"`)},
        COUNT(*) FILTER (WHERE ${inBucket(i)})::int AS ${Prisma.raw(`"n${i}"`)}`,
  ),
);

type Counted = Record<`b${number}` | `d${number}`, bigint> &
  Record<`n${number}`, number>;

/**
 * Receivables aging (T-860, D-158): what clients still owe on issued invoices, by invoice age, one page
 * of clients (largest outstanding first, then name, then id) plus the bucket totals over every match.
 * Run inside one transaction. Money is bigint in SQL and a number here: a sum can pass an `Int`.
 */
export async function receivablesAgingPage(
  db: Prisma.TransactionClient,
  caller: Caller,
  query: ReceivablesAgingQuery,
): Promise<{
  rows: ReceivablesAgingRow[];
  total: number;
  buckets: AgingBucketTotal[];
  outstandingPaise: number;
}> {
  const items = unpaid(caller, query);
  const [sum] = await db.$queryRaw<(Counted & { clients: number })[]>`
    SELECT ${bucketColumns}, COUNT(DISTINCT u."clientId")::int AS "clients"
    FROM (${items}) u`;
  const buckets: AgingBucketTotal[] = AGING_BUCKETS.map((bucket, i) => ({
    key: bucket.key,
    invoiceCount: Number(sum?.[`n${i}`] ?? 0),
    outstandingPaise: Number(sum?.[`b${i}`] ?? 0),
    debitOwedPaise: Number(sum?.[`d${i}`] ?? 0),
  }));
  const total = sum?.clients ?? 0;
  const outstandingPaise = buckets.reduce((n, b) => n + b.outstandingPaise, 0);
  if (query.skip >= total)
    return { rows: [], total, buckets, outstandingPaise };
  const found = await db.$queryRaw<
    (Counted & {
      clientId: string;
      name: string;
      invoiceCount: number;
      owed: bigint;
      debit: bigint;
    })[]
  >`
    SELECT u."clientId",
      MAX(u."clientName") AS "name",
      COUNT(*)::int AS "invoiceCount", SUM(u."owed")::bigint AS "owed",
      SUM(u."debit")::bigint AS "debit",
      ${bucketColumns}
    FROM (${items}) u
    GROUP BY u."clientId"
    ORDER BY "owed" DESC, "name", u."clientId"
    LIMIT ${query.take} OFFSET ${query.skip}`;
  const rows = found.map((row) => ({
    client: { id: row.clientId, name: row.name },
    invoiceCount: row.invoiceCount,
    bucketPaise: AGING_BUCKETS.map((_, i) => Number(row[`b${i}`])),
    outstandingPaise: Number(row.owed),
    debitOwedPaise: Number(row.debit),
  }));
  return { rows, total, buckets, outstandingPaise };
}
