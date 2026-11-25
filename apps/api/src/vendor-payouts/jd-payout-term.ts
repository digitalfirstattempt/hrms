import {
  payoutAmountPaise as termAmountPaise,
  type PayoutTermValues,
} from '@fa/shared';
import { JOINED_JOINING } from '../common/joined-joining.js';
import {
  monthStartOf,
  nextMonthStartOf,
  toDbDate,
} from '../common/date-only.js';
import type { Prisma } from '../generated/prisma/client.js';
import { slabsOf } from '../requirements/requirement-payout-terms.service.js';

/**
 * The job's own payout term for one vendor (T-1733), as `@fa/shared`'s `payoutAmountPaise` reads it; null when the
 * requirement has none for this vendor, so the vendor's own terms price the payout as before (T-2155, D-22155).
 */
export async function jdTermFor(
  db: Pick<Prisma.TransactionClient, 'requirementPayoutTerm'>,
  requirementId: string,
  vendorId: string,
): Promise<PayoutTermValues | null> {
  const row = await db.requirementPayoutTerm.findUnique({
    where: { requirementId_vendorId: { requirementId, vendorId } },
    select: { kind: true, amountPaise: true, basisPoints: true, slabs: true },
  });
  if (!row) return null;
  return {
    kind: row.kind,
    amountPaise: row.amountPaise,
    basisPoints: row.basisPoints,
    slabs: slabsOf(row.slabs),
  };
}

/**
 * The replacement days a vendor payout is guarded for (T-2308, D-22308; T-2345, D-22345): the days the job promised
 * (`requirements.replacementDays`) when it has some, else the client's replacement terms
 * (`clients.replacementDeadlineDays`), else the vendor's or agreement's days; null = no period. A 0 is a value and wins.
 * Assumed default, Owner may revise.
 */
export function replacementDaysFor(
  jdDays: number | null | undefined,
  clientDays: number | null | undefined,
  termDays: number | null | undefined,
): number | null {
  return jdDays ?? clientDays ?? termDays ?? null;
}

/**
 * The joinings a closure slab counts for one vendor on one job (D-22155): the vendor's candidates at Joined now on the
 * requirement whose joining date falls in the India month of `joiningDay`, this one included.
 */
export async function slabJoiningsInMonth(
  db: Pick<Prisma.TransactionClient, 'joining'>,
  requirementId: string,
  vendorId: string,
  joiningDay: string,
): Promise<number> {
  return db.joining.count({
    where: slabMonthWhere(requirementId, vendorId, joiningDay),
  });
}

/** The joinings `slabJoiningsInMonth` counts, as one filter, so the month's other payouts are settled on the same set. */
export function slabMonthWhere(
  requirementId: string,
  vendorId: string,
  joiningDay: string,
): Prisma.JoiningWhereInput {
  return {
    AND: [
      JOINED_JOINING,
      { submission: { requirementId, candidate: { vendorId } } },
      {
        joiningDate: {
          gte: toDbDate(monthStartOf(joiningDay)),
          lt: toDbDate(nextMonthStartOf(joiningDay)),
        },
      },
    ],
  };
}

/**
 * What one joining pays the vendor under the job's term (T-2155, D-22155), in integer paise, from the shared
 * `payoutAmountPaise`: a flat term its amount; a closure slab the per-joining rate of the tier `joiningsInMonth` reaches
 * (every joining of the month is paid at it: `raiseForJoining` settles the month's other payouts); a percent of revenue its basis
 * points of `revenuePaise`, the placement's invoice line before GST. 0 below a slab's first tier or with no revenue.
 */
export function jdTermAmountPaise(
  term: PayoutTermValues,
  basis: { joiningsInMonth: number; revenuePaise: number },
): number {
  if (term.kind === 'FLAT_PER_JOINING') {
    return termAmountPaise(term, { joinings: 1, revenueReceivedPaise: 0 });
  }
  if (term.kind === 'PERCENT_OF_REVENUE') {
    return termAmountPaise(term, {
      joinings: 1,
      revenueReceivedPaise: basis.revenuePaise,
    });
  }
  const count = Math.max(1, Math.floor(basis.joiningsInMonth));
  return (
    termAmountPaise(term, { joinings: count, revenueReceivedPaise: 0 }) / count
  );
}
