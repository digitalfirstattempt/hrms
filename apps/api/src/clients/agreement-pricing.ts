import type { CommercialTerms } from '@fa/shared';
import { fromDbDate, monthEndOf, toDbDate } from '../common/date-only.js';
import type {
  ClientServiceType,
  Prisma,
} from '../generated/prisma/client.js';

type Db = Pick<Prisma.TransactionClient, 'clientAgreement'>;

/** The fee terms of the agreement that prices one service of one client for a month (D-2020). */
export interface AgreementPricing {
  agreementId: string;
  effectiveOn: string;
  terms: CommercialTerms;
}

/**
 * The agreement that prices `serviceType` for the month starting `monthFirst` (T-1920, D-2020): live (not archived),
 * ACTIVE, of that service type, with fee terms set, and covering at least one day of the month. When two cover it the
 * one with the latest effective date wins (ties: the newer record). Null when none does, and the client's own terms
 * (and dated fee revisions) price the month as before. Not scoped, like `FeeRevisionsService.inForce`.
 */
export async function agreementPricingFor(
  db: Db,
  clientId: string,
  serviceType: ClientServiceType,
  monthFirst: string,
): Promise<AgreementPricing | null> {
  const row = await db.clientAgreement.findFirst({
    where: {
      clientId,
      serviceType,
      status: 'ACTIVE',
      archivedAt: null,
      commercialModel: { not: null },
      effectiveOn: { lte: toDbDate(monthEndOf(monthFirst)) },
      OR: [{ expiresOn: null }, { expiresOn: { gte: toDbDate(monthFirst) } }],
    },
    select: {
      id: true,
      effectiveOn: true,
      commercialModel: true,
      feePaise: true,
      feeBasisPoints: true,
      minFeePaise: true,
      feeBase: true,
    },
    orderBy: [{ effectiveOn: 'desc' }, { createdAt: 'desc' }, { id: 'desc' }],
  });
  if (!row?.commercialModel) return null;
  return {
    agreementId: row.id,
    effectiveOn: fromDbDate(row.effectiveOn),
    terms: {
      model: row.commercialModel,
      feePaise: row.feePaise,
      feeBasisPoints: row.feeBasisPoints,
      minFeePaise: row.minFeePaise,
      feeBase: row.feeBase,
      slabs: [],
      milestones: [],
    },
  };
}
