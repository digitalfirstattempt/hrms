import {
  disputeBase,
  disputesRecordedBetween,
  disputeTotals,
  noteTotalsDatedBetween as noteTotalsIn,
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
 * Month basis (T-1430, D-867): Credited and Debited "(month recorded)" belong to the month the dispute was recorded in; the "(note month)"
 * columns add the credit and debit notes by the month of the note's own date, so a month's note-month figure equals the notes dated in it.
 * Billing disputes (T-1170, F-176, D-530): contested, credited, debited and upheld taxable paise by client and month, and the
 * credit and debit notes the disputes raised. A dispute belongs to the India month it was recorded in, with its note and outcome.
 * The totals row is `disputeTotals`, the very function behind `GET /billing-disputes`, so the report, the list and the
 * accounting export agree. The rows are the same disputes grouped by client and month in SQL and paged in the database, so a
 * page costs a page whatever the window; the row cap of an export is the reports' own (`REPORT_EXPORT_MAX_ROWS` rows = groups).
 * The SQL repeats `disputeBase`'s scope (`invoiceClientSql`, the twin of `invoiceClientScope`) and search; the e2e compares
 * rows, totals and the list.
 */

/** Disputes (not withdrawn) the caller reads, recorded in the window and matching the search, as `d` with its invoice `i`, client `c` and note `n`. */
function disputesIn(
  user: Caller,
  f: ReportFilters,
  basis: 'RECORDED' | 'NOTE',
): Prisma.Sql {
  const { gte } = indiaDayRange(f.from);
  const { lt } = indiaDayRange(f.to);
  const window =
    basis === 'RECORDED'
      ? Prisma.sql`d."createdAt" >= ${gte} AND d."createdAt" < ${lt}`
      : Prisma.sql`n."noteDate" >= ${f.from}::date AND n."noteDate" <= ${f.to}::date`;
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
      AND ${window}
      ${search}`;
}

/**
 * Every row that belongs to a client and a month, from both bases (T-1430, D-867): a dispute under the month it was recorded
 * in, and a note's taxable value under the month of its own date (`noteDate`, a business day, not a time zone matter). A row
 * carries zeros for the measures of the other basis, so one GROUP BY adds them up and a month with notes but no dispute
 * recorded still appears.
 */
function events(user: Caller, f: ReportFilters): Prisma.Sql {
  return Prisma.sql`
    SELECT c."id" AS "clientId", c."code", c."name", ${MONTH} AS "month",
      1 AS "disputes", d."amountPaise" AS "contested",
      CASE WHEN n."kind" = 'CREDIT' THEN n."subtotalPaise" ELSE 0 END AS "credited",
      CASE WHEN n."kind" = 'DEBIT' THEN n."subtotalPaise" ELSE 0 END AS "debited",
      CASE WHEN d."status" = 'UPHELD' THEN d."amountPaise" ELSE 0 END AS "upheld",
      n."number" AS "note", 0 AS "creditedByNote", 0 AS "debitedByNote"
    ${disputesIn(user, f, 'RECORDED')}
    UNION ALL
    SELECT c."id", c."code", c."name", ${NOTE_MONTH},
      0, 0, 0, 0, 0, NULL,
      CASE WHEN n."kind" = 'CREDIT' THEN n."subtotalPaise" ELSE 0 END,
      CASE WHEN n."kind" = 'DEBIT' THEN n."subtotalPaise" ELSE 0 END
    ${disputesIn(user, f, 'NOTE')}`;
}

/** The India month of a `timestamp` column that holds UTC: read it as UTC first, then as India time. */
const MONTH = Prisma.sql`TO_CHAR((d."createdAt" AT TIME ZONE 'UTC') AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM')`;
const NOTE_MONTH = Prisma.sql`TO_CHAR(n."noteDate", 'YYYY-MM')`;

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
  creditedByNote: bigint;
  debitedByNote: bigint;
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
  creditedByNote: number;
  debitedByNote: number;
}): ReportCell[] {
  return [
    m.contested,
    m.credited,
    m.debited,
    m.upheld,
    m.creditedByNote,
    m.debitedByNote,
  ];
}

/** The notes dated in the window that disputes in the caller's scope raised: the totals row of the note-month columns. */
function noteTotalsDatedBetween(db: Db, user: Caller, f: ReportFilters) {
  return noteTotalsIn(db, disputeBase(user, { q: f.q }), f.from, f.to);
}

/** How many client-month rows the filters match. */
async function countGroups(
  db: Db,
  user: Caller,
  f: ReportFilters,
): Promise<number> {
  const [{ groups }] = await db.$queryRaw<{ groups: number }[]>`
    SELECT COUNT(*)::int AS "groups" FROM (
      SELECT 1 FROM (${events(user, f)}) e GROUP BY e."clientId", e."month") g`;
  return groups;
}

export const billingDisputes: RunnableReport = {
  columns: [
    { key: 'client', label: 'Client', format: 'TEXT' },
    { key: 'code', label: 'Code', format: 'CODE' },
    { key: 'month', label: 'Month', format: 'TEXT' },
    { key: 'disputes', label: 'Disputes', format: 'COUNT' },
    { key: 'contested', label: 'Contested', format: 'MONEY' },
    { key: 'credited', label: 'Credited (month recorded)', format: 'MONEY' },
    { key: 'debited', label: 'Debited (month recorded)', format: 'MONEY' },
    { key: 'upheld', label: 'Upheld', format: 'MONEY' },
    { key: 'creditedByNote', label: 'Credited (note month)', format: 'MONEY' },
    { key: 'debitedByNote', label: 'Debited (note month)', format: 'MONEY' },
    { key: 'notes', label: 'Notes raised', format: 'TEXT' },
  ],
  count: countGroups,
  async run(
    db: Db,
    user: Caller,
    f: ReportFilters,
    page: PageArgs,
  ): Promise<ReportBody> {
    const [found, total, byNote, totals] = await Promise.all([
      db.$queryRaw<GroupRow[]>`
        SELECT e."clientId", e."code", e."name", e."month",
          SUM(e."disputes")::int AS "disputes",
          SUM(e."contested")::bigint AS "contested",
          SUM(e."credited")::bigint AS "credited",
          SUM(e."debited")::bigint AS "debited",
          SUM(e."upheld")::bigint AS "upheld",
          SUM(e."creditedByNote")::bigint AS "creditedByNote",
          SUM(e."debitedByNote")::bigint AS "debitedByNote",
          STRING_AGG(e."note", ', ' ORDER BY e."note") AS "notes"
        FROM (${events(user, f)}) e
        GROUP BY e."clientId", e."code", e."name", e."month"
        ORDER BY "month" DESC, e."name" ASC, e."clientId" ASC
        LIMIT ${page.take} OFFSET ${page.skip}`,
      countGroups(db, user, f),
      noteTotalsDatedBetween(db, user, f),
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
          creditedByNote: Number(g.creditedByNote),
          debitedByNote: Number(g.debitedByNote),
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
          creditedByNote: byNote.creditedPaise,
          debitedByNote: byNote.debitedPaise,
        }),
        null,
      ],
    };
  },
};
