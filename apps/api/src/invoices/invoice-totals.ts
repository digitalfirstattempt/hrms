import type { InvoiceStanding } from '@fa/shared';
import { toDbDate } from '../common/date-only.js';
import type { Prisma } from '../generated/prisma/client.js';

/**
 * The `where` for each standing, the same order as `standingOf` (`gst.ts`): void; paid (settled >=
 * total, as `standingOf` has it); overdue (not paid, due before today); part paid (some settled, not overdue); open (none
 * settled, not overdue). Settled is compared with the total column through Prisma's field
 * references (`prisma.invoice.fields`).
 */
export function standingWhere(
  standing: InvoiceStanding,
  today: string,
  fields: Prisma.InvoiceFieldRefs,
): Prisma.InvoiceWhereInput {
  const day = toDbDate(today);
  const total = fields.totalPaise;
  switch (standing) {
    case 'VOID':
      return { status: 'VOID' };
    case 'PAID':
      return { status: 'ISSUED', settledPaise: { gte: total } };
    case 'OVERDUE':
      return {
        status: 'ISSUED',
        settledPaise: { lt: total },
        dueDate: { lt: day },
      };
    case 'PART_PAID':
      return {
        status: 'ISSUED',
        settledPaise: { gt: 0, lt: total },
        dueDate: { gte: day },
      };
    case 'OPEN':
      return { status: 'ISSUED', settledPaise: 0, dueDate: { gte: day } };
  }
}

/**
 * "Still owes money": an issued invoice whose settled amount is below its total (T-502). The
 * Outstanding tab (`GET /invoices?outstanding=true`) and the payments overview (T-778, D-103)
 * both filter with this, so their totals cannot differ.
 */
export function owingWhere(
  fields: Prisma.InvoiceFieldRefs,
): Prisma.InvoiceWhereInput {
  return { status: 'ISSUED', settledPaise: { lt: fields.totalPaise } };
}

/**
 * Issued invoices dated from `from` to `to`, both `YYYY-MM-DD` and inclusive (void ones are in no total,
 * D-038). The one definition of revenue by period: the Client billing report (D-063) and the dashboard
 * revenue chart (T-780, D-114) both filter with it, so their months cannot differ.
 */
export function issuedBetween(
  from: string,
  to: string,
): Prisma.InvoiceWhereInput {
  return {
    status: 'ISSUED',
    invoiceDate: { gte: toDbDate(from), lte: toDbDate(to) },
  };
}

/** What the invoice list and the dashboard total: issued invoices (void ones left out) as integer paise. */
export type InvoiceTotals = { invoicedPaise: number; outstandingPaise: number };

/**
 * The one definition of "invoiced" and "outstanding" money (T-502, T-515): over the issued invoices
 * that match `where`, invoiced = the sum of the totals and outstanding = invoiced less what is
 * settled (cash plus TDS). The list totals on `/invoices` and the dashboard tiles both come from
 * here, so they cannot differ.
 */
export async function invoiceTotals(
  db: Pick<Prisma.TransactionClient, 'invoice'>,
  where: Prisma.InvoiceWhereInput,
): Promise<InvoiceTotals> {
  const sum = await db.invoice.aggregate(totalsArgs(where));
  return totalsOf(sum._sum);
}

/** The totals from an aggregate's `_sum`, for a caller that runs the aggregate inside its own `$transaction([...])`. */
export function totalsOf(sum: {
  totalPaise: number | null;
  settledPaise: number | null;
}): InvoiceTotals {
  const invoicedPaise = sum.totalPaise ?? 0;
  return {
    invoicedPaise,
    outstandingPaise: invoicedPaise - (sum.settledPaise ?? 0),
  };
}

/** The aggregate `invoiceTotals` runs, for a caller that batches it into its own `$transaction([...])` (the list). */
export function totalsArgs(where: Prisma.InvoiceWhereInput) {
  return {
    where: { AND: [where, { status: 'ISSUED' as const }] },
    _sum: { totalPaise: true as const, settledPaise: true as const },
  };
}
