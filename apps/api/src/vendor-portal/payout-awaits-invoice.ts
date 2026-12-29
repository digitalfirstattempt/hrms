import type { VendorSession } from '../auth/vendor-session.js';
import { vendorCandidateScope } from '../common/data-scope.js';
import { MAX_SEAT_LINKS } from '../common/seat-chain.js';
import {
  anyOfSeatWhere,
  lineOfJoiningWhere,
} from '../common/seat-invoice-line.js';
import type { Prisma } from '../generated/prisma/client.js';
import { BILLABLE_JOINING } from '../invoices/billable-page.js';

/**
 * The joinings whose vendor payout has no amount yet only because the client is not invoiced (T-2561, D-22561): the
 * vendor's own percent-of-revenue term on the job, a client fee owed (`BILLABLE_JOINING`, so never a drop with nothing
 * owed), no payout row (a cancelled one says so itself) and no line on an issued invoice. It follows `raiseForJoining`
 * and `priceRevenuePayouts` (`vendor-payouts/payout-sync.ts`): change them together.
 */
export function awaitsInvoiceWhere(
  vendor: VendorSession,
  joiningIds: readonly string[],
): Prisma.JoiningWhereInput {
  return {
    AND: [
      { id: { in: [...joiningIds] } },
      { submission: { candidate: vendorCandidateScope(vendor) } },
      {
        submission: {
          requirement: {
            payoutTerms: {
              some: {
                vendorId: vendor.id,
                kind: 'PERCENT_OF_REVENUE',
                basisPoints: { gt: 0 },
              },
            },
          },
        },
      },
      BILLABLE_JOINING,
      { vendorPayouts: { none: {} } },
      {
        NOT: lineOfJoiningWhere({
          archivedAt: null,
          invoice: { status: 'ISSUED' },
        }),
      },
    ],
  };
}

/**
 * Which of a page's joinings wait for the client's invoice (`awaitsInvoiceWhere`), by id: never a percent, an amount or
 * a fee. A seat pays once, so a joining whose seat already has a standing payout on another joining is left out; that
 * second read runs only when there is something to check. Nothing is read for a recruiter seat, which sees no payout.
 */
export async function joiningsAwaitingInvoice(
  db: Pick<Prisma.TransactionClient, 'joining'>,
  vendor: VendorSession,
  joiningIds: readonly string[],
): Promise<Set<string>> {
  if (!vendor.isMain || joiningIds.length === 0) return new Set();
  const waiting = await db.joining.findMany({
    where: awaitsInvoiceWhere(vendor, joiningIds),
    select: { id: true },
    take: joiningIds.length,
  });
  const ids = new Set(waiting.map((joining) => joining.id));
  if (ids.size === 0) return ids;
  const paidSeats = await db.joining.findMany({
    where: {
      AND: [
        { id: { in: [...ids] } },
        anyOfSeatWhere(
          { vendorPayouts: { some: { status: { not: 'CANCELLED' } } } },
          MAX_SEAT_LINKS,
          MAX_SEAT_LINKS,
        ),
      ],
    },
    select: { id: true },
    take: ids.size,
  });
  for (const { id } of paidSeats) ids.delete(id);
  return ids;
}
