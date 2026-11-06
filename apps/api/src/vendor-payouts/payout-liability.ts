import { fromDbDate } from '../common/date-only.js';
import { PERSON_SELECT } from '../common/person-summary.response.js';
import type { Prisma } from '../generated/prisma/client.js';
import type { VendorPayoutLiabilityResponse } from './dto/vendor-payout.response.js';

/** The fields of `VendorPayoutLiabilityResponse` (T-851, D-351). */
export const LIABILITY_SELECT = {
  id: true,
  reason: true,
  rule: true,
  droppedOn: true,
  daysServed: true,
  periodDays: true,
  amountPaise: true,
  status: true,
  note: true,
  recordedBy: { select: PERSON_SELECT },
  createdAt: true,
  decidedBy: { select: PERSON_SELECT },
  decidedAt: true,
  decisionNote: true,
  reducedPaise: true,
  clawbackPaise: true,
  recoveredAt: true,
  recoveredBy: { select: PERSON_SELECT },
  recoveryNote: true,
} satisfies Prisma.VendorPayoutLiabilitySelect;

type LiabilityRow = Prisma.VendorPayoutLiabilityGetPayload<{
  select: typeof LIABILITY_SELECT;
}>;

export function liabilityResponse(
  row: LiabilityRow,
): VendorPayoutLiabilityResponse {
  const { droppedOn, createdAt, decidedAt, recoveredAt, ...rest } = row;
  return {
    ...rest,
    droppedOn: fromDbDate(droppedOn) as string,
    recordedAt: createdAt.toISOString(),
    decidedAt: decidedAt?.toISOString() ?? null,
    recoveredAt: recoveredAt?.toISOString() ?? null,
  };
}
