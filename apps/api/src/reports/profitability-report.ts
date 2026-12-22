import { Prisma } from '../generated/prisma/client.js';
import { invoiceClientScope, invoiceClientSql } from '../common/data-scope.js';
import { toDbDate } from '../common/date-only.js';
import { issuedBetween } from '../invoices/invoice-totals.js';
import type { ReportCell, ReportRow } from './dto/report.response.js';
import type {
  ReportBody,
  ReportFilters,
  RunnableReport,
} from './report-defs.js';
import type { Caller, Db } from './report-metrics.js';

/**
 * Client profitability (T-835, F-102, D-231 to D-233): revenue less the vendor payouts on the
 * client's placements. Money is integer paise in every cell, the margin integer basis points.
 * Revenue is the issued invoices' subtotals (GST is the government's, not ours) dated in the window,
 * less the approved write-offs on them with their GST share taken out and the credit notes on them (D-960). A payout counts when it is due in
 * the window and not cancelled. The caller's client scope (`invoiceClientScope`) is `AND`ed into every
 * query, so a Manager's numbers cover the clients they manage and Accounts' every client.
 */

export const contains = (q: string) => ({
  contains: q,
  mode: 'insensitive' as const,
});

/** `CLI-0001`: the client code column, zero padded to four digits. */
function clientCode(code: number): string {
  return `CLI-${String(code).padStart(4, '0')}`;
}

/** Payouts that count in the window: due in it, not cancelled. */
export function payoutsInWindow(
  f: ReportFilters,
): Prisma.VendorPayoutWhereInput {
  return {
    status: { not: 'CANCELLED' },
    dueOn: { gte: toDbDate(f.from), lte: toDbDate(f.to) },
  };
}

/** The payouts raised on a joining of the client: joining, then its submission's requirement. */
function clientPayouts(f: ReportFilters): Prisma.ClientWhereInput {
  return {
    requirements: {
      some: {
        submissions: {
          some: { joining: { vendorPayouts: { some: payoutsInWindow(f) } } },
        },
      },
    },
  };
}

/** Clients in the caller's scope with an issued invoice or a counted payout in the window, narrowed by the name search. */
function profitClientsWhere(
  user: Caller,
  f: ReportFilters,
): Prisma.ClientWhereInput {
  return {
    AND: [
      invoiceClientScope(user),
      {
        OR: [
          { invoices: { some: issuedBetween(f.from, f.to) } },
          clientPayouts(f),
        ],
      },
      f.q ? { name: contains(f.q) } : {},
    ],
  };
}

/** The clients of one row, or of every client the filters match. */
type Slice = { clientId: string } | { clients: Prisma.ClientWhereInput };

function invoiceSlice(slice: Slice): Prisma.InvoiceWhereInput {
  return 'clientId' in slice
    ? { clientId: slice.clientId }
    : { client: slice.clients };
}

function payoutSlice(slice: Slice): Prisma.VendorPayoutWhereInput {
  const client = 'clientId' in slice ? { id: slice.clientId } : slice.clients;
  return { joining: { submission: { requirement: { client } } } };
}

/**
 * The approved write-offs on the window's issued invoices, GST share taken out: each amount times
 * subtotal over total, by integer maths in `bigint` (the product passes 2^31). `clientId` null =
 * every client the filters match (SQL cannot reuse the Prisma `where`, so the scope and the name
 * search are repeated here; change both together).
 */
async function writtenOffPaise(
  db: Db,
  user: Caller,
  f: ReportFilters,
  clientId: string | null,
): Promise<number> {
  const rows = await db.$queryRaw<{ paise: bigint | null }[]>(Prisma.sql`
    SELECT SUM(w."amountPaise"::bigint * i."subtotalPaise" / NULLIF(i."totalPaise", 0)) AS paise
    FROM invoice_write_offs w
    JOIN invoices i ON i.id = w."invoiceId"
    JOIN clients c ON c.id = i."clientId"
    WHERE w."status" = 'APPROVED'
      AND i."status" = 'ISSUED'
      AND i."invoiceDate" BETWEEN ${toDbDate(f.from)} AND ${toDbDate(f.to)}
      AND ${invoiceClientSql(user)}
      AND ${clientId === null ? Prisma.sql`TRUE` : Prisma.sql`c.id = ${clientId}`}
      AND ${f.q ? Prisma.sql`c."name" ILIKE ${`%${f.q.replace(/[\\%_]/g, '\\$&')}%`}` : Prisma.sql`TRUE`}`);
  return Number(rows[0]?.paise ?? 0);
}

/**
 * The credit notes on the window's issued invoices (T-9858, D-960): their taxable value, which is revenue given back.
 * Same invoice window, scope and name search as `writtenOffPaise`; change them together. Debit notes are not added (D-287).
 */
async function creditedPaise(
  db: Db,
  user: Caller,
  f: ReportFilters,
  clientId: string | null,
): Promise<number> {
  const rows = await db.$queryRaw<{ paise: bigint | null }[]>(Prisma.sql`
    SELECT SUM(n."subtotalPaise"::bigint) AS paise
    FROM invoice_notes n
    JOIN invoices i ON i.id = n."invoiceId"
    JOIN clients c ON c.id = i."clientId"
    WHERE n."kind" = 'CREDIT'
      AND i."status" = 'ISSUED'
      AND i."invoiceDate" BETWEEN ${toDbDate(f.from)} AND ${toDbDate(f.to)}
      AND ${invoiceClientSql(user)}
      AND ${clientId === null ? Prisma.sql`TRUE` : Prisma.sql`c.id = ${clientId}`}
      AND ${f.q ? Prisma.sql`c."name" ILIKE ${`%${f.q.replace(/[\\%_]/g, '\\$&')}%`}` : Prisma.sql`TRUE`}`);
  return Number(rows[0]?.paise ?? 0);
}

/** Margin in basis points, rounded half up (away from zero for a loss); null when there is no revenue. */
export function marginBasisPoints(
  revenuePaise: number,
  profitPaise: number,
): number | null {
  if (revenuePaise <= 0) return null;
  const sign = profitPaise < 0 ? -1 : 1;
  return (
    sign *
    Math.floor(
      (Math.abs(profitPaise) * 10000 * 2 + revenuePaise) / (revenuePaise * 2),
    )
  );
}

/** The seven money cells every profitability row shows: invoiced, written off, credit notes, revenue, cost, profit, margin (T-964, T-9858). */
export function profitFigures(
  invoicedPaise: number,
  writtenOffPaise: number,
  creditedPaise: number,
  costPaise: number,
): ReportCell[] {
  const revenue = invoicedPaise - writtenOffPaise - creditedPaise;
  const profit = revenue - costPaise;
  return [
    invoicedPaise,
    writtenOffPaise,
    creditedPaise,
    revenue,
    costPaise,
    profit,
    marginBasisPoints(revenue, profit),
  ];
}

/** Invoiced, written off, revenue, vendor payouts, profit and margin for one slice. */
async function profitCells(
  db: Db,
  user: Caller,
  f: ReportFilters,
  slice: Slice,
): Promise<ReportCell[]> {
  const [invoiced, payouts, writtenOff, credited] = await Promise.all([
    db.invoice.aggregate({
      where: { AND: [issuedBetween(f.from, f.to), invoiceSlice(slice)] },
      _sum: { subtotalPaise: true },
    }),
    db.vendorPayout.aggregate({
      where: { AND: [payoutsInWindow(f), payoutSlice(slice)] },
      _sum: { amountPaise: true, adjustmentPaise: true },
    }),
    writtenOffPaise(db, user, f, 'clientId' in slice ? slice.clientId : null),
    creditedPaise(db, user, f, 'clientId' in slice ? slice.clientId : null),
  ]);
  return profitFigures(
    invoiced._sum.subtotalPaise ?? 0,
    writtenOff,
    credited,
    (payouts._sum.amountPaise ?? 0) + (payouts._sum.adjustmentPaise ?? 0),
  );
}

export const clientProfitability: RunnableReport = {
  columns: [
    { key: 'client', label: 'Client', format: 'TEXT' },
    { key: 'code', label: 'Code', format: 'CODE' },
    { key: 'invoiced', label: 'Invoiced (before GST)', format: 'MONEY' },
    { key: 'writtenOff', label: 'Written off', format: 'MONEY' },
    { key: 'credited', label: 'Credit notes', format: 'MONEY' },
    { key: 'revenue', label: 'Revenue', format: 'MONEY' },
    { key: 'payouts', label: 'Vendor payouts', format: 'MONEY' },
    { key: 'profit', label: 'Profit', format: 'MONEY' },
    { key: 'margin', label: 'Margin', format: 'BASIS_POINTS' },
  ],
  count: (db, user, f) =>
    db.client.count({ where: profitClientsWhere(user, f) }),
  async run(db, user, f, page): Promise<ReportBody> {
    const where = profitClientsWhere(user, f);
    const [clients, total] = await Promise.all([
      db.client.findMany({
        where,
        select: { id: true, code: true, name: true },
        orderBy: [{ name: 'asc' }, { id: 'asc' }],
        ...page,
      }),
      db.client.count({ where }),
    ]);
    const rows = await Promise.all(
      clients.map(async (client): Promise<ReportRow> => {
        const cells = await profitCells(db, user, f, { clientId: client.id });
        return {
          id: client.id,
          cells: [client.name, clientCode(client.code), ...cells],
        };
      }),
    );
    // Every client the filters match, not only this page.
    const totals = await profitCells(db, user, f, { clients: where });
    return { rows, total, totals: ['Total', null, ...totals] };
  },
};
