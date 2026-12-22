import type { CommercialTerms } from '@fa/shared';
import { fromDbDate, monthEndOf, toDbDate } from '../common/date-only.js';
import type { ClientServiceType, Prisma } from '../generated/prisma/client.js';

type Db = Pick<Prisma.TransactionClient, 'clientAgreement'>;

/** The fee terms of the agreement that prices one service of one client for a month (D-2020). */
export interface AgreementPricing {
  agreementId: string;
  effectiveOn: string;
  terms: CommercialTerms;
}

/** The agreements that price a month (D-2020): live, ACTIVE, with fee terms set, and covering at least one day of it. */
function pricingWhere(monthFirst: string) {
  return {
    status: 'ACTIVE',
    archivedAt: null,
    commercialModel: { not: null },
    // A flat fee left empty prices nothing, so an older agreement or the client's own terms stand.
    NOT: { commercialModel: 'FLAT', feePaise: null },
    effectiveOn: { lte: toDbDate(monthEndOf(monthFirst)) },
    OR: [{ expiresOn: null }, { expiresOn: { gte: toDbDate(monthFirst) } }],
  } satisfies Prisma.ClientAgreementWhereInput;
}

const PRICING_SELECT = {
  id: true,
  effectiveOn: true,
  commercialModel: true,
  feePaise: true,
  feeBasisPoints: true,
  minFeePaise: true,
  feeBase: true,
} satisfies Prisma.ClientAgreementSelect;

/** The latest effective date wins, ties go to the newer record. */
const PRICING_ORDER = [
  { effectiveOn: 'desc' },
  { createdAt: 'desc' },
  { id: 'desc' },
] satisfies Prisma.ClientAgreementOrderByWithRelationInput[];

type PricingRow = Prisma.ClientAgreementGetPayload<{
  select: typeof PRICING_SELECT;
}>;

function pricingOf(row: PricingRow | null): AgreementPricing | null {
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
    where: { clientId, serviceType, ...pricingWhere(monthFirst) },
    select: PRICING_SELECT,
    orderBy: PRICING_ORDER,
  });
  return pricingOf(row);
}

/** An agreement that prices a client, with the title a person knows it by. */
export interface TitledAgreementPricing extends AgreementPricing {
  title: string;
}

/**
 * `agreementPricingFor` for many clients and both services in one read (T-2507): keyed by `agreementKey`. Not scoped:
 * the caller passes ids it already read in scope.
 */
export async function agreementPricingByClient(
  db: Db,
  clientIds: string[],
  monthFirst: string,
): Promise<Map<string, TitledAgreementPricing>> {
  const rows = await db.clientAgreement.findMany({
    where: { clientId: { in: clientIds }, ...pricingWhere(monthFirst) },
    select: {
      ...PRICING_SELECT,
      clientId: true,
      serviceType: true,
      title: true,
    },
    orderBy: PRICING_ORDER,
  });
  const found = new Map<string, TitledAgreementPricing>();
  for (const row of rows) {
    const pricing = pricingOf(row);
    if (!pricing || !row.serviceType) continue;
    const key = agreementKey(row.clientId, row.serviceType);
    if (!found.has(key)) found.set(key, { ...pricing, title: row.title });
  }
  return found;
}

export const agreementKey = (
  clientId: string,
  serviceType: ClientServiceType,
) => `${clientId}:${serviceType}`;
