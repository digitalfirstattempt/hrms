import { Injectable } from '@nestjs/common';
import { VENDOR_PAYOUT_FORECAST_NOTE } from '@fa/shared';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { vendorScope } from '../common/data-scope.js';
import { fromDbDate, indiaDay } from '../common/date-only.js';
import { LIVE_SUBMISSION } from '../common/live-submission.js';
import { READ_TRANSACTION } from '../common/transaction-options.js';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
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

type Caller = Pick<SessionUser, 'id' | 'role' | 'agencyId'>;

/** Placements read per query while the whole forecast is worked out. */
const BATCH = 500;

const FORECAST_SELECT = {
  id: true,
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
  joining: { select: { joiningDate: true, annualCtcPaise: true } },
} satisfies Prisma.SubmissionSelect;

type Row = Prisma.SubmissionGetPayload<{ select: typeof FORECAST_SELECT }>;

function toItem(row: Row, today: string): PayoutForecastItem | null {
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
  if (terms.payoutKind === null || terms.payoutDays === null) return null;
  return {
    id: row.id,
    vendor: { id: vendor.id, code: vendor.code, name: vendor.name },
    candidate: { id: candidate.id, code: candidate.code, name: candidate.name },
    kind: terms.payoutKind,
    basisPoints: terms.payoutBasisPoints,
    flatPaise: terms.payoutFlatPaise,
    ctcPaise,
    expectedPaise: payoutAmountPaise(
      {
        kind: terms.payoutKind,
        basisPoints: terms.payoutBasisPoints,
        flatPaise: terms.payoutFlatPaise,
      },
      ctcPaise,
    ),
    joiningDate,
    expectedDueOn: joiningDate
      ? payoutDueOn(joiningDate, terms.payoutDays)
      : null,
  };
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
 * at Selected for a candidate a vendor sent, where the vendor is not archived, has payout terms and
 * no live payout exists for the placement yet. Its expected commission is worked out with
 * `payoutAmountPaise` from the vendor's current terms and the scheduled joining's CTC, the same
 * function that prices the real payout. Nothing is written and nothing here is payable. Scope is
 * `vendorScope`: the Owner and Accounts all, a Manager their own vendors, others none.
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
          vendor: {
            AND: [
              vendorScope(caller),
              {
                archivedAt: null,
                OR: [
                  { payoutKind: { not: null } },
                  { commercialAgreements: { some: { voidedAt: null } } },
                ],
              },
            ],
          },
        },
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
        for (const row of rows) {
          const item = toItem(row, today);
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
