import {
  isStaffingFeeModel,
  type ClientFeeCtcBasis,
  type CommercialTerms,
} from '@fa/shared';
import { toDbDate } from '../common/date-only.js';
import type { Prisma } from '../generated/prisma/client.js';
import { agreementKey, agreementPricingByClient } from './agreement-pricing.js';
import { termsOf } from './client-commercial.js';

type Db = Pick<
  Prisma.TransactionClient,
  'client' | 'clientFeeRevision' | 'clientAgreement'
>;

/** The fee terms billing uses for a client, and where they come from. */
export interface BillingTerms extends CommercialTerms {
  /** What a percentage is taken of; null = the annual CTC. */
  feeCtcBasis: ClientFeeCtcBasis | null;
  /** The active agreement these terms come from; null = the client's own terms. */
  agreement: { id: string; title: string } | null;
}

/**
 * The terms billing uses for each client on `day` (T-2507): an ACTIVE agreement with fee terms first (D-2020), else the
 * approved fee revision in force (D-337), else the terms on the client row. The one answer for every screen that shows
 * a client's fee, so a page never names a fee the invoice does not charge. A client that takes both services answers
 * for the family of its own terms: a staffing model reads the payroll staffing agreement, any other the recruitment one.
 * Three reads whatever the number of clients. **Not scoped**: pass ids already read in the caller's scope.
 */
export async function billingTermsFor(
  db: Db,
  clientIds: string[],
  day: string,
): Promise<Map<string, BillingTerms>> {
  const ids = [...new Set(clientIds)];
  const result = new Map<string, BillingTerms>();
  if (ids.length === 0) return result;
  const agreements = await agreementPricingByClient(
    db,
    ids,
    `${day.slice(0, 7)}-01`,
  );
  // The order of `FeeRevisionsService.inForce`: the last start on or before the day, then the later decision.
  const revisions = await db.clientFeeRevision.findMany({
    where: {
      clientId: { in: ids },
      status: 'APPROVED',
      effectiveFrom: { lte: toDbDate(day) },
    },
    distinct: ['clientId'],
    orderBy: [
      { clientId: 'asc' },
      { effectiveFrom: 'desc' },
      { decidedAt: 'desc' },
      { id: 'desc' },
    ],
    select: {
      clientId: true,
      model: true,
      feePaise: true,
      feeBasisPoints: true,
      minFeePaise: true,
      feeBase: true,
      feeRules: true,
    },
  });
  const revised = new Map(revisions.map((r) => [r.clientId, termsOf(r)]));
  const clients = await db.client.findMany({
    where: { id: { in: ids } },
    select: {
      id: true,
      serviceType: true,
      feeCtcBasis: true,
      commercialModel: true,
      feePaise: true,
      feeBasisPoints: true,
      minFeePaise: true,
      feeBase: true,
      feeRules: true,
    },
  });
  for (const client of clients) {
    const own = revised.get(client.id) ?? termsOf(client);
    const service =
      client.serviceType !== 'BOTH'
        ? client.serviceType
        : isStaffingFeeModel(own.model)
          ? 'PAYROLL_STAFFING'
          : 'RECRUITMENT';
    const agreed = agreements.get(agreementKey(client.id, service));
    result.set(client.id, {
      ...(agreed?.terms ?? own),
      feeCtcBasis: client.feeCtcBasis,
      agreement: agreed
        ? { id: agreed.agreementId, title: agreed.title }
        : null,
    });
  }
  return result;
}
