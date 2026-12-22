import { Prisma } from '../generated/prisma/client.js';
import { invoiceClientScope, invoiceClientSql } from '../common/data-scope.js';
import { toDbDate } from '../common/date-only.js';
import { issuedBetween } from '../invoices/invoice-totals.js';
import type {
  ReportBody,
  ReportFilters,
  RunnableReport,
} from './report-defs.js';
import type { ReportRow } from './dto/report.response.js';
import {
  contains,
  payoutsInWindow,
  profitFigures,
} from './profitability-report.js';
import type { Caller, Db } from './report-metrics.js';

/**
 * Placement profitability (T-964, F-102, D-273 to D-275): the client report's numbers one level down. A placement is a
 * submission (a candidate at a job). Its revenue is its invoice lines on the window's issued invoices, less its share
 * of the invoice's approved write-offs and of its credit notes (D-960); its cost is its joining's live vendor payouts due in the window. Money is
 * integer paise, the margin integer basis points, so the placements of a client add up to the client's row.
 */

/** Active invoice lines of an issued invoice dated in the window: through the line's own joining or its submission. */
function lineInWindow(f: ReportFilters): Prisma.InvoiceLineWhereInput {
  return { archivedAt: null, invoice: issuedBetween(f.from, f.to) };
}

/** Placements in the caller's client scope, narrowed by the search on candidate, job or client. */
function scoped(user: Caller, f: ReportFilters): Prisma.SubmissionWhereInput {
  return {
    requirement: { client: invoiceClientScope(user) },
    ...(f.q
      ? {
          OR: [
            { candidate: { name: contains(f.q) } },
            { requirement: { title: contains(f.q) } },
            { requirement: { client: { name: contains(f.q) } } },
          ],
        }
      : {}),
  };
}

/** Scoped placements with an invoiced line or a counted payout in the window: the report's rows. */
function placementsWhere(
  user: Caller,
  f: ReportFilters,
): Prisma.SubmissionWhereInput {
  return {
    AND: [
      scoped(user, f),
      {
        OR: [
          { invoiceLines: { some: lineInWindow(f) } },
          { joining: { invoiceLines: { some: lineInWindow(f) } } },
          { joining: { vendorPayouts: { some: payoutsInWindow(f) } } },
        ],
      },
    ],
  };
}

type Money = { invoiced: number; writtenOff: number; credited: number };

/**
 * Invoiced and written off per placement, grouped by placement (`ids` = the page) or as one total over every placement
 * the filters match (`ids` null). An invoice's written-off amount is the sum of its approved write-offs with the GST share
 * taken out, each by integer maths in `bigint` as in the client report; it is then split over the invoice's lines by
 * running total (`floor(W x cumulative / subtotal)` less the same for the line before), so the lines add up to the
 * invoice's amount to the paisa. SQL cannot reuse the Prisma `where`, so the scope and the search are repeated here;
 * change both together with `scoped`.
 */
async function lineMoney(
  db: Db,
  user: Caller,
  f: ReportFilters,
  ids: string[] | null,
): Promise<Map<string | null, Money>> {
  const rows = await db.$queryRaw<
    {
      sid: string | null;
      invoiced: bigint;
      written_off: bigint;
      credited: bigint;
    }[]
  >(Prisma.sql`
    WITH wo AS (
      SELECT w."invoiceId", SUM(w."amountPaise"::bigint * i."subtotalPaise" / NULLIF(i."totalPaise", 0)) AS paise
      FROM invoice_write_offs w
      JOIN invoices i ON i.id = w."invoiceId"
      WHERE w."status" = 'APPROVED'
        AND i."status" = 'ISSUED'
        AND i."invoiceDate" BETWEEN ${toDbDate(f.from)} AND ${toDbDate(f.to)}
      GROUP BY w."invoiceId"
    ), cn AS (
      SELECT n."invoiceId", SUM(n."subtotalPaise"::bigint) AS paise
      FROM invoice_notes n
      JOIN invoices i ON i.id = n."invoiceId"
      WHERE n."kind" = 'CREDIT'
        AND i."status" = 'ISSUED'
        AND i."invoiceDate" BETWEEN ${toDbDate(f.from)} AND ${toDbDate(f.to)}
      GROUP BY n."invoiceId"
    ), ln AS (
      SELECT COALESCE(l."submissionId", j."submissionId") AS sid,
        l."feePaise"::bigint AS fee,
        i."subtotalPaise"::bigint AS subtotal,
        COALESCE(wo.paise, 0) AS wo,
        COALESCE(cn.paise, 0) AS cn,
        SUM(l."feePaise") OVER (PARTITION BY l."invoiceId" ORDER BY l."createdAt", l.id) AS cum
      FROM invoice_lines l
      JOIN invoices i ON i.id = l."invoiceId"
      LEFT JOIN joinings j ON j.id = l."joiningId"
      LEFT JOIN wo ON wo."invoiceId" = i.id
      LEFT JOIN cn ON cn."invoiceId" = i.id
      WHERE l."archivedAt" IS NULL
        AND i."status" = 'ISSUED'
        AND i."invoiceDate" BETWEEN ${toDbDate(f.from)} AND ${toDbDate(f.to)}
    )
    SELECT ${ids === null ? Prisma.sql`NULL::text` : Prisma.sql`ln.sid`} AS sid,
      SUM(ln.fee) AS invoiced,
      SUM(FLOOR(ln.wo * ln.cum / NULLIF(ln.subtotal, 0)) - FLOOR(ln.wo * (ln.cum - ln.fee) / NULLIF(ln.subtotal, 0))) AS written_off,
      SUM(FLOOR(ln.cn * ln.cum / NULLIF(ln.subtotal, 0)) - FLOOR(ln.cn * (ln.cum - ln.fee) / NULLIF(ln.subtotal, 0))) AS credited
    FROM ln
    JOIN submissions s ON s.id = ln.sid
    JOIN candidates cd ON cd.id = s."candidateId"
    JOIN requirements r ON r.id = s."requirementId"
    JOIN clients c ON c.id = r."clientId"
    WHERE ${invoiceClientSql(user)}
      AND ${f.q ? Prisma.sql`(cd."name" ILIKE ${`%${f.q.replace(/[\\%_]/g, '\\$&')}%`} OR r."title" ILIKE ${`%${f.q.replace(/[\\%_]/g, '\\$&')}%`} OR c."name" ILIKE ${`%${f.q.replace(/[\\%_]/g, '\\$&')}%`})` : Prisma.sql`TRUE`}
      AND ${ids === null ? Prisma.sql`TRUE` : ids.length ? Prisma.sql`ln.sid IN (${Prisma.join(ids)})` : Prisma.sql`FALSE`}
    ${ids === null ? Prisma.empty : Prisma.sql`GROUP BY ln.sid`}`);
  return new Map(
    rows.map((r) => [
      r.sid,
      {
        invoiced: Number(r.invoiced),
        writtenOff: Number(r.written_off),
        credited: Number(r.credited),
      },
    ]),
  );
}

export const placementProfitability: RunnableReport = {
  columns: [
    { key: 'candidate', label: 'Candidate', format: 'TEXT' },
    { key: 'client', label: 'Client', format: 'TEXT' },
    { key: 'job', label: 'Job', format: 'TEXT' },
    { key: 'invoiced', label: 'Invoiced (before GST)', format: 'MONEY' },
    { key: 'writtenOff', label: 'Written off', format: 'MONEY' },
    { key: 'credited', label: 'Credit notes', format: 'MONEY' },
    { key: 'revenue', label: 'Revenue', format: 'MONEY' },
    { key: 'payout', label: 'Vendor payout', format: 'MONEY' },
    { key: 'profit', label: 'Profit', format: 'MONEY' },
    { key: 'margin', label: 'Margin', format: 'BASIS_POINTS' },
  ],
  count: (db, user, f) =>
    db.submission.count({ where: placementsWhere(user, f) }),
  async run(db, user, f, page): Promise<ReportBody> {
    const where = placementsWhere(user, f);
    const [placements, total] = await Promise.all([
      db.submission.findMany({
        where,
        select: {
          id: true,
          candidate: { select: { name: true } },
          requirement: {
            select: { title: true, client: { select: { name: true } } },
          },
          joining: { select: { id: true } },
        },
        orderBy: [
          { requirement: { client: { name: 'asc' } } },
          { candidate: { name: 'asc' } },
          { id: 'asc' },
        ],
        ...page,
      }),
      db.submission.count({ where }),
    ]);
    const joiningIds = placements.flatMap((p) =>
      p.joining ? [p.joining.id] : [],
    );
    const [money, payouts, totalMoney, totalPayouts] = await Promise.all([
      lineMoney(
        db,
        user,
        f,
        placements.map((p) => p.id),
      ),
      db.vendorPayout.groupBy({
        by: ['joiningId'],
        where: { AND: [payoutsInWindow(f), { joiningId: { in: joiningIds } }] },
        _sum: { amountPaise: true, adjustmentPaise: true },
      }),
      lineMoney(db, user, f, null),
      db.vendorPayout.aggregate({
        where: {
          AND: [
            payoutsInWindow(f),
            { joining: { submission: scoped(user, f) } },
          ],
        },
        _sum: { amountPaise: true, adjustmentPaise: true },
      }),
    ]);
    const costOf = new Map(
      payouts.map((p) => [
        p.joiningId,
        (p._sum.amountPaise ?? 0) + (p._sum.adjustmentPaise ?? 0),
      ]),
    );
    const rows = placements.map((p): ReportRow => {
      const m = money.get(p.id);
      return {
        id: p.id,
        cells: [
          p.candidate.name,
          p.requirement.client.name,
          p.requirement.title,
          ...profitFigures(
            m?.invoiced ?? 0,
            m?.writtenOff ?? 0,
            m?.credited ?? 0,
            p.joining ? (costOf.get(p.joining.id) ?? 0) : 0,
          ),
        ],
      };
    });
    const t = totalMoney.get(null);
    return {
      rows,
      total,
      totals: [
        'Total',
        null,
        null,
        ...profitFigures(
          t?.invoiced ?? 0,
          t?.writtenOff ?? 0,
          t?.credited ?? 0,
          (totalPayouts._sum.amountPaise ?? 0) +
            (totalPayouts._sum.adjustmentPaise ?? 0),
        ),
      ],
    };
  },
};
