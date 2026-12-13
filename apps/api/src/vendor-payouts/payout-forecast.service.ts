import { Injectable } from '@nestjs/common';
import { VENDOR_PAYOUT_FORECAST_NOTE, type PayoutTermValues } from '@fa/shared';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { vendorScope } from '../common/data-scope.js';
import {
  fromDbDate,
  indiaDay,
  monthStartOf,
  nextMonthStartOf,
  toDbDate,
} from '../common/date-only.js';
import { LIVE_SUBMISSION } from '../common/live-submission.js';
import { READ_TRANSACTION } from '../common/transaction-options.js';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { slabsOf } from '../requirements/requirement-payout-terms.service.js';
import {
  effectiveTerms,
  LIVE_AGREEMENTS_SELECT,
} from '../vendors/commercial-terms.js';
import type { ListPayoutForecastQuery } from './dto/list-payout-forecast.query.js';
import type {
  PayoutForecastItem,
  PayoutForecastPage,
} from './dto/payout-forecast.response.js';
import { payoutAmountPaise, payoutDueOn } from './payout-amount.js';
import { jdTermAmountPaise, slabJoiningsInMonth } from './jd-payout-term.js';

type Caller = Pick<SessionUser, 'id' | 'role' | 'agencyId'>;

/** Placements read per query while the whole forecast is worked out. */
const BATCH = 500;

/** The live issued invoice line that bills a placement, newest first: the revenue a percent-of-revenue job term reads. */
const REVENUE_LINE = {
  where: { archivedAt: null, invoice: { status: 'ISSUED' } },
  select: { feePaise: true, createdAt: true },
  orderBy: { createdAt: 'desc' },
  take: 1,
} as const satisfies Prisma.Submission$invoiceLinesArgs;

const FORECAST_SELECT = {
  id: true,
  requirementId: true,
  invoiceLines: REVENUE_LINE,
  candidate: {
    select: {
      id: true,
      code: true,
      name: true,
      vendor: {
        select: {
          id: true,
          code: true,
          name: true,
          payoutKind: true,
          payoutBasisPoints: true,
          payoutFlatPaise: true,
          payoutDays: true,
          replacementDays: true,
          commercialAgreements: LIVE_AGREEMENTS_SELECT,
        },
      },
    },
  },
  joining: {
    select: {
      joiningDate: true,
      annualCtcPaise: true,
      invoiceLines: REVENUE_LINE,
    },
  },
} satisfies Prisma.SubmissionSelect;

type Row = Prisma.SubmissionGetPayload<{ select: typeof FORECAST_SELECT }>;

/** The job's own payout term for the placement's vendor (T-1733), with what pricing it needs; null = none. */
type JobTerm = { term: PayoutTermValues; joiningsInMonth: number };

/** The fee of the placement's newest live invoice line (joining or selection line), else null: not invoiced yet. */
function revenueOf(row: Row): number | null {
  const lines = [
    ...row.invoiceLines,
    ...(row.joining?.invoiceLines ?? []),
  ].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
  return lines[0]?.feePaise ?? null;
}

function toItem(
  row: Row,
  today: string,
  job: JobTerm | null,
): PayoutForecastItem | null {
  const { vendor, ...candidate } = row.candidate;
  if (!vendor) return null;
  const ctcPaise = row.joining?.annualCtcPaise ?? null;
  const joiningDate = row.joining ? fromDbDate(row.joining.joiningDate) : null;
  // No joining date yet: price it on the terms in force today (T-847, D-330).
  const terms = effectiveTerms(
    vendor,
    vendor.commercialAgreements,
    joiningDate ?? today,
  );
  const vendorTerms = terms.payoutKind !== null && terms.payoutDays !== null;
  if (!job && !vendorTerms) return null;
  // The same days `raiseForJoining` sets: the vendor's own, else due on the joining day.
  const days = vendorTerms ? (terms.payoutDays ?? 0) : 0;
  const base = {
    id: row.id,
    vendor: { id: vendor.id, code: vendor.code, name: vendor.name },
    candidate: { id: candidate.id, code: candidate.code, name: candidate.name },
    ctcPaise,
    joiningDate,
    expectedDueOn: joiningDate ? payoutDueOn(joiningDate, days) : null,
  };
  if (job) {
    // The job's term prices the payout (T-2155, D-22155), as a FLAT row; a percent of revenue is unknown until invoiced.
    const revenue = revenueOf(row);
    const expectedPaise =
      job.term.kind === 'PERCENT_OF_REVENUE' && revenue === null
        ? null
        : jdTermAmountPaise(job.term, {
            joiningsInMonth: job.joiningsInMonth,
            revenuePaise: revenue ?? 0,
          });
    return {
      ...base,
      kind: 'FLAT',
      basisPoints: null,
      flatPaise: expectedPaise,
      expectedPaise,
    };
  }
  return {
    ...base,
    kind: terms.payoutKind ?? 'FLAT',
    basisPoints: terms.payoutBasisPoints,
    flatPaise: terms.payoutFlatPaise,
    expectedPaise: payoutAmountPaise(
      {
        kind: terms.payoutKind ?? 'FLAT',
        basisPoints: terms.payoutBasisPoints,
        flatPaise: terms.payoutFlatPaise,
      },
      ctcPaise,
    ),
  };
}

/**
 * The vendor's Selected placements on a job expected to join in the India month of `day` (the payout audit): live, at
 * Selected, no live payout on the joining (the forecast's own rows), with a joining date in that month, or, for today's
 * month, no joining row yet (the forecast prices those on today). Counted whatever the forecast's page or filters.
 */
async function selectedInMonth(
  tx: Prisma.TransactionClient,
  requirementId: string,
  vendorId: string,
  day: string,
  today: string,
): Promise<number> {
  const inMonth: Prisma.JoiningWhereInput = {
    joiningDate: {
      gte: toDbDate(monthStartOf(day)),
      lt: toDbDate(nextMonthStartOf(day)),
    },
  };
  const when: Prisma.SubmissionWhereInput =
    day.slice(0, 7) === today.slice(0, 7)
      ? { OR: [{ joining: { is: null } }, { joining: { is: inMonth } }] }
      : { joining: { is: inMonth } };
  return tx.submission.count({
    where: {
      AND: [
        LIVE_SUBMISSION,
        { stage: 'SELECTED' },
        { requirementId, candidate: { vendorId } },
        {
          NOT: {
            joining: {
              vendorPayouts: { some: { status: { not: 'CANCELLED' } } },
            },
          },
        },
        when,
      ],
    },
  });
}

/**
 * The job payout terms of one batch's placements, by submission id (T-2155): one query for every (job, vendor) pair,
 * and for a closure slab the month's expected count (the payout audit): the vendor's joinings at Joined on that job in
 * the joining's month (today's while there is no joining date) plus every Selected placement of that job and vendor
 * expected in the same month (`selectedInMonth`), counted once per (job, vendor, month), so two Selected in one month
 * are both priced at the tier the month reaches with both, whatever the page or filter.
 */
async function jobTermsOf(
  tx: Prisma.TransactionClient,
  rows: readonly Row[],
  today: string,
): Promise<Map<string, JobTerm>> {
  const pairs = rows.flatMap((r) =>
    r.candidate.vendor
      ? [{ requirementId: r.requirementId, vendorId: r.candidate.vendor.id }]
      : [],
  );
  const found = new Map<string, JobTerm>();
  if (pairs.length === 0) return found;
  const terms = await tx.requirementPayoutTerm.findMany({
    where: { OR: pairs },
    select: {
      requirementId: true,
      vendorId: true,
      kind: true,
      amountPaise: true,
      basisPoints: true,
      slabs: true,
    },
    // At most one term per pair, and a batch has at most BATCH pairs.
    take: BATCH,
  });
  const byPair = new Map(
    terms.map((t) => [`${t.requirementId}:${t.vendorId}`, t]),
  );
  const counts = new Map<string, number>();
  for (const row of rows) {
    const vendorId = row.candidate.vendor?.id;
    const t = vendorId ? byPair.get(`${row.requirementId}:${vendorId}`) : null;
    if (!t || !vendorId) continue;
    const term: PayoutTermValues = {
      kind: t.kind,
      amountPaise: t.amountPaise,
      basisPoints: t.basisPoints,
      slabs: slabsOf(t.slabs),
    };
    let joiningsInMonth = 1;
    if (term.kind === 'CLOSURE_SLAB') {
      const day = row.joining ? fromDbDate(row.joining.joiningDate) : today;
      const key = `${row.requirementId}:${vendorId}:${day.slice(0, 7)}`;
      let expected = counts.get(key);
      if (expected === undefined) {
        const [joined, selected] = await Promise.all([
          slabJoiningsInMonth(tx, row.requirementId, vendorId, day),
          selectedInMonth(tx, row.requirementId, vendorId, day, today),
        ]);
        // This placement is one of the Selected counted; never price below it.
        expected = joined + Math.max(selected, 1);
        counts.set(key, expected);
      }
      joiningsInMonth = expected;
    }
    found.set(row.id, { term, joiningsInMonth });
  }
  return found;
}

/** Earliest expected due day first, placements with no date last, then by candidate name. */
function byDueDay(a: PayoutForecastItem, b: PayoutForecastItem): number {
  if (a.expectedDueOn !== b.expectedDueOn) {
    if (a.expectedDueOn === null) return 1;
    if (b.expectedDueOn === null) return -1;
    return a.expectedDueOn < b.expectedDueOn ? -1 : 1;
  }
  return (
    a.candidate.name.localeCompare(b.candidate.name) || (a.id < b.id ? -1 : 1)
  );
}

/**
 * Vendor payout forecast (T-891, F-158, D-216 to D-218): read-only. A placement is a live submission
 * at Selected for a candidate a vendor sent, where the vendor is not archived, has payout terms or a
 * payout term on the job, and no live payout exists for the placement yet. It is priced the way
 * `raiseForJoining` prices the real payout: the job's own term for the vendor first (T-2155, D-22155:
 * flat, the slab tier the month reaches with this joining, a percent of the placement's invoice line,
 * unknown until invoiced), else `payoutAmountPaise` from the vendor's current terms and the scheduled
 * joining's CTC. Nothing is written and nothing here is payable. Scope is `vendorScope`: the Owner and
 * Accounts all, a Manager their own vendors, others none.
 */
@Injectable()
export class PayoutForecastService {
  constructor(private readonly prisma: PrismaService) {}

  async forecast(
    caller: Caller,
    query: ListPayoutForecastQuery,
  ): Promise<PayoutForecastPage> {
    const filters: Prisma.SubmissionWhereInput[] = [
      LIVE_SUBMISSION,
      { stage: 'SELECTED' },
      {
        candidate: {
          vendor: { AND: [vendorScope(caller), { archivedAt: null }] },
        },
      },
      {
        OR: [
          {
            candidate: {
              vendor: {
                OR: [
                  { payoutKind: { not: null } },
                  { commercialAgreements: { some: { voidedAt: null } } },
                ],
              },
            },
          },
          // A job term for some vendor; `jobTermsOf` keeps only the candidate's own vendor's.
          {
            requirement: { payoutTerms: { some: { vendorId: { not: null } } } },
          },
        ],
      },
      {
        NOT: {
          joining: {
            vendorPayouts: { some: { status: { not: 'CANCELLED' } } },
          },
        },
      },
    ];
    if (query.vendorId)
      filters.push({ candidate: { vendorId: query.vendorId } });
    if (query.q) {
      const contains = { contains: query.q, mode: 'insensitive' } as const;
      filters.push({
        OR: [
          { candidate: { name: contains } },
          { candidate: { vendor: { name: contains } } },
        ],
      });
    }
    const where: Prisma.SubmissionWhereInput = { AND: filters };
    const today = indiaDay(new Date());

    // The order is by a computed day, so every match is read in id-ordered batches (never one
    // unbounded query) in one snapshot, then sorted and cut to the page.
    const items = await this.prisma.$transaction(async (tx) => {
      const found: PayoutForecastItem[] = [];
      let cursor: string | undefined;
      for (;;) {
        const rows = await tx.submission.findMany({
          where,
          select: FORECAST_SELECT,
          orderBy: { id: 'asc' },
          take: BATCH,
          ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
        });
        const jobTerms = await jobTermsOf(tx, rows, today);
        for (const row of rows) {
          const item = toItem(row, today, jobTerms.get(row.id) ?? null);
          if (item) found.push(item);
        }
        if (rows.length < BATCH) return found;
        cursor = rows[rows.length - 1].id;
      }
    }, READ_TRANSACTION);

    items.sort(byDueDay);
    const priced = items.filter((i) => i.expectedPaise !== null);
    const start = (query.page - 1) * query.pageSize;
    return {
      items: items.slice(start, start + query.pageSize),
      total: items.length,
      page: query.page,
      pageSize: query.pageSize,
      totals: {
        count: items.length,
        expectedPaise: priced.reduce(
          (sum, i) => sum + (i.expectedPaise ?? 0),
          0,
        ),
        unpricedCount: items.length - priced.length,
        nextDueOn:
          items.find((i) => i.expectedDueOn !== null)?.expectedDueOn ?? null,
      },
      note: VENDOR_PAYOUT_FORECAST_NOTE,
    };
  }
}
