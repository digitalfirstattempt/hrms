import type { PayoutTermValues } from '@fa/shared';
import {
  monthStartOf,
  nextMonthStartOf,
  toDbDate,
} from '../common/date-only.js';
import { JOINED_JOINING } from '../common/joined-joining.js';
import type { Prisma } from '../generated/prisma/client.js';
import { slabsOf } from '../requirements/requirement-payout-terms.service.js';
import { jdTermAmountPaise } from '../vendor-payouts/jd-payout-term.js';

/**
 * Recruiter terms on a job (T-2307, D-22307, FLOW-014): a term the job holds for a person replaces the global
 * incentive rule's pay for that person on that job. Keyed `requirementId|userId`.
 */
export type RecruiterTerms = Map<string, PayoutTermValues>;

export function termKey(requirementId: string, userId: string): string {
  return `${requirementId}|${userId}`;
}

/** The terms the jobs in `pairs` hold for the people in `pairs`, in one read. */
export async function loadRecruiterTerms(
  db: Pick<Prisma.TransactionClient, 'requirementPayoutTerm'>,
  pairs: { requirementId: string; userIds: string[] }[],
): Promise<RecruiterTerms> {
  const terms: RecruiterTerms = new Map();
  if (pairs.length === 0) return terms;
  const requirementIds = [...new Set(pairs.map((p) => p.requirementId))];
  const userIds = [...new Set(pairs.flatMap((p) => p.userIds))];
  const rows = await db.requirementPayoutTerm.findMany({
    where: { requirementId: { in: requirementIds }, userId: { in: userIds } },
    select: {
      requirementId: true,
      userId: true,
      kind: true,
      amountPaise: true,
      basisPoints: true,
      slabs: true,
    },
  });
  for (const row of rows) {
    if (!row.userId) continue;
    terms.set(termKey(row.requirementId, row.userId), {
      kind: row.kind,
      amountPaise: row.amountPaise,
      basisPoints: row.basisPoints,
      slabs: slabsOf(row.slabs),
    });
  }
  return terms;
}

/** What a flat or slab term writes on an incentive row: a per-joining row at the term's rate. */
export type TermPrice = { ratePaise: number; amountPaise: number };

/**
 * One joining's pay under a flat or closure-slab term; `null` for a percent-of-revenue term (it is raised on receipts,
 * `termReceiptPaise`) and below a slab's first tier. `joiningsInMonth` is the person's joinings on the job that month.
 */
export function termJoiningPrice(
  term: PayoutTermValues,
  joiningsInMonth: number,
): TermPrice | null {
  if (term.kind === 'PERCENT_OF_REVENUE') return null;
  const amountPaise = jdTermAmountPaise(term, {
    joiningsInMonth,
    revenuePaise: 0,
  });
  return amountPaise >= 1 ? { ratePaise: amountPaise, amountPaise } : null;
}

/** A percent-of-revenue term's pay on the client money received (cash and TDS) for the joining; 0 for the other kinds. */
export function termReceiptPaise(
  term: PayoutTermValues,
  receivedPaise: number,
): number {
  if (term.kind !== 'PERCENT_OF_REVENUE') return 0;
  return jdTermAmountPaise(term, {
    joiningsInMonth: 1,
    revenuePaise: receivedPaise,
  });
}

/** Whether a term is the percent-of-revenue kind, paid only on money received. */
export function isReceiptTerm(term: PayoutTermValues | undefined): boolean {
  return term?.kind === 'PERCENT_OF_REVENUE';
}

/**
 * The joinings a closure-slab term counts for one person on one job in the month of `joiningDay`: Joined now, owned by
 * them (or by someone who reports to them, a Team Lead's team), joining date in that India month.
 */
export function slabJoiningsWhere(
  requirementId: string,
  personId: string,
  joiningDay: string,
): Prisma.JoiningWhereInput {
  return {
    AND: [
      JOINED_JOINING,
      {
        submission: {
          requirementId,
          owner: { OR: [{ id: personId }, { reportsToId: personId }] },
        },
      },
      {
        joiningDate: {
          gte: toDbDate(monthStartOf(joiningDay)),
          lt: toDbDate(nextMonthStartOf(joiningDay)),
        },
      },
    ],
  };
}
