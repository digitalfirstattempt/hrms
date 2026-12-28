import type { Prisma } from '../generated/prisma/client.js';
import { agreementOn } from '../vendors/commercial-terms.js';

/** Agreement versions read for one vendor's payment days (T-2471); a vendor has a handful. */
export const PAYMENT_DAYS_VERSIONS_MAX = 200;

export type PaymentDaysVersion = {
  effectiveFrom: Date;
  payoutDays: number | null;
};

/** The vendor's agreement versions not voided, for `paymentDaysOn`. `vendorId` is always the session's own. */
export function paymentDaysVersions(
  db: Pick<Prisma.TransactionClient, 'vendorCommercialAgreement'>,
  vendorId: string,
): Promise<PaymentDaysVersion[]> {
  return db.vendorCommercialAgreement.findMany({
    where: { vendorId, voidedAt: null },
    select: { effectiveFrom: true, payoutDays: true },
    take: PAYMENT_DAYS_VERSIONS_MAX,
  });
}

/**
 * The vendor's payment days on `day` (`YYYY-MM-DD`, India): the agreement version in force, else the vendor's standard
 * days, else null. The one rule of the vendor's Lineups and its job card (T-2561, D-22561).
 */
export function paymentDaysOn(
  versions: readonly PaymentDaysVersion[],
  standardDays: number | null | undefined,
  day: string,
): number | null {
  return agreementOn(versions, day)?.payoutDays ?? standardDays ?? null;
}
