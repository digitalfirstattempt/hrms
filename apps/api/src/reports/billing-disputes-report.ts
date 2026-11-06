import { BadRequestException } from '@nestjs/common';
import {
  disputeBase,
  disputesRecordedBetween,
  disputeTotals,
} from '../billing-disputes/dispute-totals.js';
import { indiaDay, monthLabel } from '../common/date-only.js';
import type { Prisma } from '../generated/prisma/client.js';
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
 * credit and debit notes the disputes raised. A dispute belongs to the month it was recorded in, with its note and outcome.
 * The totals row is `disputeTotals`, the very function behind `GET /billing-disputes`, so the report, the list and the
 * accounting export agree; the rows are the same disputes folded by client and month.
 */

/** Most disputes one report reads. A window with more is refused with a sentence, never cut short. */
export const DISPUTE_REPORT_MAX_ROWS = 20_000;

const SELECT = {
  amountPaise: true,
  status: true,
  createdAt: true,
  invoice: {
    select: {
      clientId: true,
      clientName: true,
      client: { select: { code: true } },
    },
  },
  note: { select: { number: true, kind: true, subtotalPaise: true } },
} satisfies Prisma.BillingDisputeSelect;

type Group = {
  clientId: string;
  clientName: string;
  code: number;
  month: string;
  disputes: number;
  contested: number;
  credited: number;
  debited: number;
  upheld: number;
  notes: string[];
};

/** The disputes the filters match: the caller's scope, the search and the window (withdrawn ones count nowhere). */
function inWindow(
  user: Caller,
  f: ReportFilters,
): Prisma.BillingDisputeWhereInput {
  return {
    AND: [disputeBase(user, { q: f.q }), disputesRecordedBetween(f.from, f.to)],
  };
}

function clientCode(code: number): string {
  return `CLI-${String(code).padStart(4, '0')}`;
}

async function groups(
  db: Db,
  user: Caller,
  f: ReportFilters,
): Promise<Group[]> {
  const found = await db.billingDispute.findMany({
    where: { AND: [inWindow(user, f), { status: { not: 'WITHDRAWN' } }] },
    select: SELECT,
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    take: DISPUTE_REPORT_MAX_ROWS + 1,
  });
  if (found.length > DISPUTE_REPORT_MAX_ROWS) {
    throw new BadRequestException(
      `This window has more than ${DISPUTE_REPORT_MAX_ROWS} disputes. Choose a shorter window, then run the report again.`,
    );
  }
  const byKey = new Map<string, Group>();
  for (const d of found) {
    const month = indiaDay(d.createdAt).slice(0, 7);
    const key = `${d.invoice.clientId}:${month}`;
    const group = byKey.get(key) ?? {
      clientId: d.invoice.clientId,
      clientName: d.invoice.clientName,
      code: d.invoice.client.code,
      month,
      disputes: 0,
      contested: 0,
      credited: 0,
      debited: 0,
      upheld: 0,
      notes: [],
    };
    group.disputes += 1;
    group.contested += d.amountPaise;
    if (d.status === 'UPHELD') group.upheld += d.amountPaise;
    if (d.note) {
      if (d.note.kind === 'CREDIT') group.credited += d.note.subtotalPaise;
      if (d.note.kind === 'DEBIT') group.debited += d.note.subtotalPaise;
      group.notes.push(d.note.number);
    }
    byKey.set(key, group);
  }
  return [...byKey.values()].sort(
    (a, b) =>
      b.month.localeCompare(a.month) ||
      a.clientName.localeCompare(b.clientName) ||
      a.clientId.localeCompare(b.clientId),
  );
}

function moneyCells(m: {
  contested: number;
  credited: number;
  debited: number;
  upheld: number;
}): ReportCell[] {
  return [m.contested, m.credited, m.debited, m.upheld];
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
  async count(db, user, f) {
    return (await groups(db, user, f)).length;
  },
  async run(
    db: Db,
    user: Caller,
    f: ReportFilters,
    page: PageArgs,
  ): Promise<ReportBody> {
    const all = await groups(db, user, f);
    const totals = await disputeTotals(db, inWindow(user, f));
    const rows = all
      .slice(page.skip, page.skip + page.take)
      .map((g): ReportRow => ({
        id: `${g.clientId}:${g.month}`,
        cells: [
          g.clientName,
          clientCode(g.code),
          monthLabel(g.month),
          g.disputes,
          ...moneyCells(g),
          g.notes.length > 0 ? g.notes.join(', ') : null,
        ],
      }));
    return {
      rows,
      total: all.length,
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
