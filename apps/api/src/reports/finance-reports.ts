import {
  EXPENSE_CATEGORIES,
  EXPENSE_CATEGORY_LABEL,
  type ExpenseCategory,
} from '@fa/shared';
import {
  expenseScope,
  invoiceClientScope,
  invoiceScope,
  paymentScope,
} from '../common/data-scope.js';
import { fromDbDate, toDbDate } from '../common/date-only.js';
import { expenseSearch } from '../expenses/expense-search.js';
import type { Prisma } from '../generated/prisma/client.js';
import {
  issuedBetween,
  totalsArgs,
  totalsOf,
} from '../invoices/invoice-totals.js';
import type { ReportCell, ReportRow } from './dto/report.response.js';
import type {
  PageArgs,
  ReportBody,
  ReportFilters,
  RunnableReport,
} from './report-defs.js';
import { billingDisputes } from './billing-disputes-report.js';
import { placementProfitability } from './placement-profitability-report.js';
import { clientProfitability } from './profitability-report.js';
import type { Caller, Db } from './report-metrics.js';

/**
 * The finance reports (T-604, D-063): client billing and expenses. Money is integer paise in every
 * cell (the screen formats it, the CSV writes rupees); counts and sums come from the database with
 * the caller's data scope `AND`ed into each query, so a Manager's invoice numbers equal what
 * `GET /invoices` returns for them.
 */

const contains = (q: string) => ({ contains: q, mode: 'insensitive' as const });

/** `CLI-0001`: the client code column, zero padded to four digits. */
function clientCode(code: number): string {
  return `CLI-${String(code).padStart(4, '0')}`;
}

// ---------------------------------------------------------------------------------------------
// Client billing

/** Issued invoices dated in the window (void ones are in no total, D-038), as `GET /invoices?from&to` reads them. */
function billedInWindow(f: ReportFilters): Prisma.InvoiceWhereInput {
  return {
    AND: [
      issuedBetween(f.from, f.to),
      f.costCentre
        ? { costCentre: { equals: f.costCentre, mode: 'insensitive' } }
        : {},
    ],
  };
}

/** Clients the caller may bill-read that have an issued invoice in the window, narrowed by the name search. */
function billedClientsWhere(
  user: Caller,
  f: ReportFilters,
): Prisma.ClientWhereInput {
  return {
    AND: [
      invoiceClientScope(user),
      { invoices: { some: billedInWindow(f) } },
      f.q ? { name: contains(f.q) } : {},
    ],
  };
}

/** Invoices behind one set of cells: the caller's scope, the window and the slice (a client, or every matching client). */
function invoicesWhere(
  user: Caller,
  f: ReportFilters,
  slice: Prisma.InvoiceWhereInput,
): Prisma.InvoiceWhereInput {
  return { AND: [invoiceScope(user), billedInWindow(f), slice] };
}

/**
 * Count, invoiced, collected (cash), TDS, write-offs and credits, and outstanding over the invoices in `where`.
 * Invoiced and outstanding are the invoice list's own totals (`totalsArgs` / `totalsOf`, D-053); the cash and TDS are
 * the live payments on those invoices. Whatever else settled them (credit notes and approved write-offs, D-946) is the
 * rest of what is settled, so invoiced less collected, TDS and that column is always outstanding (T-2508).
 */
async function billingCells(
  db: Db,
  user: Caller,
  where: Prisma.InvoiceWhereInput,
): Promise<ReportCell[]> {
  const [invoices, payments] = await Promise.all([
    db.invoice.aggregate({ ...totalsArgs(where), _count: true }),
    db.payment.aggregate({
      where: {
        AND: [paymentScope(user), { archivedAt: null }, { invoice: where }],
      },
      _sum: { amountPaise: true, tdsPaise: true },
    }),
  ]);
  const { invoicedPaise, outstandingPaise } = totalsOf(invoices._sum);
  const collectedPaise = payments._sum.amountPaise ?? 0;
  const tdsPaise = payments._sum.tdsPaise ?? 0;
  return [
    invoices._count,
    invoicedPaise,
    collectedPaise,
    tdsPaise,
    invoicedPaise - outstandingPaise - collectedPaise - tdsPaise,
    outstandingPaise,
  ];
}

const clientBilling: RunnableReport = {
  columns: [
    { key: 'client', label: 'Client', format: 'TEXT' },
    { key: 'code', label: 'Code', format: 'CODE' },
    { key: 'invoices', label: 'Invoices', format: 'COUNT' },
    { key: 'invoiced', label: 'Invoiced (incl. GST)', format: 'MONEY' },
    { key: 'collected', label: 'Collected on these', format: 'MONEY' },
    { key: 'tds', label: 'TDS', format: 'MONEY' },
    { key: 'credits', label: 'Write-offs and credits', format: 'MONEY' },
    { key: 'outstanding', label: 'Outstanding today', format: 'MONEY' },
  ],
  count: (db, user, f) =>
    db.client.count({ where: billedClientsWhere(user, f) }),
  async run(db, user, f, page): Promise<ReportBody> {
    const where = billedClientsWhere(user, f);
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
        const cells = await billingCells(
          db,
          user,
          invoicesWhere(user, f, { clientId: client.id }),
        );
        return {
          id: client.id,
          cells: [client.name, clientCode(client.code), ...cells],
        };
      }),
    );
    // Every client the filters match, not only this page: the same builders over the whole set.
    const totals = await billingCells(
      db,
      user,
      invoicesWhere(user, f, { client: billedClientsWhere(user, f) }),
    );
    return { rows, total, totals: ['Total', null, ...totals] };
  },
};

// ---------------------------------------------------------------------------------------------
// Expenses by month and category

const MONTHS = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
] as const;

/** `2026-10` as "Oct 2026". */
function monthLabel(month: string): string {
  return `${MONTHS[Number(month.slice(5, 7)) - 1]} ${month.slice(0, 4)}`;
}

/**
 * Expenses in the caller's scope that were spent in the window, not archived, rejected ones left
 * out (they are not money spent), narrowed by the category and the Expenses page's own search.
 */
function expensesWhere(
  user: Caller,
  f: ReportFilters,
): Prisma.ExpenseWhereInput {
  const category = EXPENSE_CATEGORIES.find((c) => c === f.status);
  return {
    AND: [
      expenseScope(user),
      {
        archivedAt: null,
        status: { not: 'REJECTED' },
        spentOn: { gte: toDbDate(f.from), lte: toDbDate(f.to) },
      },
      category ? { category } : {},
      f.q ? expenseSearch(f.q) : {},
    ],
  };
}

type Money = { count: number; approved: number; pending: number };
const EMPTY: Money = { count: 0, approved: 0, pending: 0 };

function moneyCells(m: Money): ReportCell[] {
  return [m.count, m.approved, m.pending, m.approved + m.pending];
}

type ExpenseGroup = { month: string; category: ExpenseCategory } & Money;

/**
 * One row per month and category that has expenses in the window, newest month first, then in the
 * category list's order, plus the totals row over all of them. The database groups by day, category
 * and status (at most 8 x 2 rows a day); the days are folded into months here. All rows are read
 * and paged in memory: a window of a few years is a few hundred rows.
 */
async function expenseGroups(
  db: Db,
  user: Caller,
  f: ReportFilters,
): Promise<{ groups: ExpenseGroup[]; totals: Money }> {
  const grouped = await db.expense.groupBy({
    by: ['category', 'spentOn', 'status'],
    where: expensesWhere(user, f),
    _count: { _all: true },
    _sum: { amountPaise: true },
  });
  const byKey = new Map<string, ExpenseGroup>();
  const totals: Money = { ...EMPTY };
  for (const g of grouped) {
    const month = fromDbDate(g.spentOn).slice(0, 7);
    const key = `${month}:${g.category}`;
    const group = byKey.get(key) ?? { month, category: g.category, ...EMPTY };
    const amount = g._sum.amountPaise ?? 0;
    for (const into of [group, totals]) {
      into.count += g._count._all;
      if (g.status === 'APPROVED') into.approved += amount;
      else into.pending += amount;
    }
    byKey.set(key, group);
  }
  const groups = [...byKey.values()].sort(
    (a, b) =>
      b.month.localeCompare(a.month) ||
      EXPENSE_CATEGORIES.indexOf(a.category) -
        EXPENSE_CATEGORIES.indexOf(b.category),
  );
  return { groups, totals };
}

const expenses: RunnableReport = {
  columns: [
    { key: 'month', label: 'Month', format: 'TEXT' },
    { key: 'category', label: 'Category', format: 'TEXT' },
    { key: 'expenses', label: 'Expenses', format: 'COUNT' },
    { key: 'approved', label: 'Approved', format: 'MONEY' },
    { key: 'pending', label: 'Pending', format: 'MONEY' },
    { key: 'total', label: 'Total', format: 'MONEY' },
  ],
  async count(db, user, f) {
    return (await expenseGroups(db, user, f)).groups.length;
  },
  async run(
    db: Db,
    user: Caller,
    f: ReportFilters,
    page: PageArgs,
  ): Promise<ReportBody> {
    const { groups, totals } = await expenseGroups(db, user, f);
    return {
      rows: groups.slice(page.skip, page.skip + page.take).map((g) => ({
        id: `${g.month}:${g.category}`,
        cells: [
          monthLabel(g.month),
          EXPENSE_CATEGORY_LABEL[g.category],
          ...moneyCells(g),
        ],
      })),
      total: groups.length,
      totals: ['Total', null, ...moneyCells(totals)],
    };
  },
};

export const FINANCE_REPORTS = {
  CLIENT_BILLING: clientBilling,
  EXPENSES: expenses,
  CLIENT_PROFITABILITY: clientProfitability,
  PLACEMENT_PROFITABILITY: placementProfitability,
  BILLING_DISPUTES: billingDisputes,
} as const;
