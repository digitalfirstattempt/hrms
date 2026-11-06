import {
  disputeBase,
  disputesRecordedBetween,
  disputeTotals,
} from '../billing-disputes/dispute-totals.js';
import { invoiceClientSql } from '../common/data-scope.js';
import { indiaDayRange, monthLabel } from '../common/date-only.js';
import { Prisma } from '../generated/prisma/client.js';
import type { ReportCell, ReportRow } from './dto/report.response.js';
import type {
  PageArgs,
  ReportBody,
  ReportFilters,
  RunnableReport,
} from './report-defs.js';
import type { Caller, Db } from './report-metrics.js';

/**
 * Billing disputes (T-1170, F-176, D-530): contested, credited, debited and upheld taxable paise by client and month, and the
 * credit and debit notes the disputes raised. A dispute belongs to the India month it was recorded in, with its note and outcome.
 * The totals row is `disputeTotals`, the very function behind `GET /billing-disputes`, so the report, the list and the
 * accounting export agree. The rows are the same disputes grouped by client and month in SQL and paged in the database, so a
 * page costs a page whatever the window; the row cap of an export is the reports' own (`REPORT_EXPORT_MAX_ROWS` rows = groups).
 * The SQL repeats `disputeBase`'s scope (`invoiceClientSql`, the twin of `invoiceClientScope`) and search; the e2e compares
 * rows, totals and the list.
 */

/** Disputes (not withdrawn) the caller reads, recorded in the window and matching the search, as `d` with its invoice `i`, client `c` and note `n`. */
function disputesIn(user: Caller, f: ReportFilters): Prisma.Sql {
  const { gte } = indiaDayRange(f.from);
  const { lt } = indiaDayRange(f.to);
  const search = f.q
    ? Prisma.sql`AND (POSITION(LOWER(${f.q}) IN LOWER(d."description")) > 0
        OR POSITION(LOWER(${f.q}) IN LOWER(i."number")) > 0
        OR POSITION(LOWER(${f.q}) IN LOWER(i."clientName")) > 0)`
    : Prisma.empty;
  return Prisma.sql`
    FROM "billing_disputes" d
    JOIN "invoices" i ON i."id" = d."invoiceId"
    JOIN "clients" c ON c."id" = i."clientId"
    LEFT JOIN "invoice_notes" n ON n."id" = d."noteId"
    WHERE ${invoiceClientSql(user)}
      AND d."status" <> 'WITHDRAWN'
      AND d."createdAt" >= ${gte} AND d."createdAt" < ${lt}
      ${search}`;
}

/** The India month of a `timestamp` column that holds UTC: read it as UTC first, then as India time. */
const MONTH = Prisma.sql`TO_CHAR((d."createdAt" AT TIME ZONE 'UTC') AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM')`;
const GROUP = Prisma.sql`GROUP BY c."id", c."code", c."name", ${MONTH}`;

type GroupRow = {
  clientId: string;
  code: number;
  name: string;
  month: string;
  disputes: number;
  contested: bigint;
  credited: bigint;
  debited: bigint;
  upheld: bigint;
  notes: string | null;
};

function clientCode(code: number): string {
  return `CLI-${String(code).padStart(4, '0')}`;
}

function moneyCells(m: {
  contested: number;
  credited: number;
  debited: number;
  upheld: number;
}): ReportCell[] {
  return [m.contested, m.credited, m.debited, m.upheld];
}

/** How many client-month rows the filters match. */
async function countGroups(
  db: Db,
  user: Caller,
  f: ReportFilters,
): Promise<number> {
  const [{ groups }] = await db.$queryRaw<{ groups: number }[]>`
    SELECT COUNT(*)::int AS "groups" FROM (
      SELECT 1 ${disputesIn(user, f)} ${GROUP}) g`;
  return groups;
}

export const billingDisputes: RunnableReport = {
  columns: [
    { key: 'client', label: 'Client', format: 'TEXT' },
    { key: 'code', label: 'Code', format: 'CODE' },
    { key: 'month', label: 'Month', format: 'TEXT' },
    { key: 'disputes', label: 'Disputes', format: 'COUNT' },
    { key: 'contested', label: 'Contested', format: 'MONEY' },
    { key: 'credited', label: 'Credited', format: 'MONEY' },
    { key: 'debited', label: 'Debited', format: 'MONEY' },
    { key: 'upheld', label: 'Upheld', format: 'MONEY' },
    { key: 'notes', label: 'Notes raised', format: 'TEXT' },
  ],
  count: countGroups,
  async run(
    db: Db,
    user: Caller,
    f: ReportFilters,
    page: PageArgs,
  ): Promise<ReportBody> {
    const [found, total, totals] = await Promise.all([
      db.$queryRaw<GroupRow[]>`
        SELECT c."id" AS "clientId", c."code", c."name", ${MONTH} AS "month",
          COUNT(*)::int AS "disputes",
          SUM(d."amountPaise")::bigint AS "contested",
          COALESCE(SUM(n."subtotalPaise") FILTER (WHERE n."kind" = 'CREDIT'), 0)::bigint AS "credited",
          COALESCE(SUM(n."subtotalPaise") FILTER (WHERE n."kind" = 'DEBIT'), 0)::bigint AS "debited",
          COALESCE(SUM(d."amountPaise") FILTER (WHERE d."status" = 'UPHELD'), 0)::bigint AS "upheld",
          STRING_AGG(n."number", ', ' ORDER BY n."number") AS "notes"
        ${disputesIn(user, f)} ${GROUP}
        ORDER BY "month" DESC, c."name" ASC, c."id" ASC
        LIMIT ${page.take} OFFSET ${page.skip}`,
      countGroups(db, user, f),
      disputeTotals(db, {
        AND: [
          disputeBase(user, { q: f.q }),
          disputesRecordedBetween(f.from, f.to),
        ],
      }),
    ]);
    const rows = found.map((g): ReportRow => ({
      id: `${g.clientId}:${g.month}`,
      cells: [
        g.name,
        clientCode(g.code),
        monthLabel(g.month),
        g.disputes,
        ...moneyCells({
          contested: Number(g.contested),
          credited: Number(g.credited),
          debited: Number(g.debited),
          upheld: Number(g.upheld),
        }),
        g.notes,
      ],
    }));
    return {
      rows,
      total,
      totals: [
        'Total',
        null,
        null,
        totals.count,
        ...moneyCells({
          contested: totals.contestedPaise,
          credited: totals.creditedPaise,
          debited: totals.debitedPaise,
          upheld: totals.upheldPaise,
        }),
        null,
      ],
    };
  },
};
