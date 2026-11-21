import { fromDbDate } from '../common/date-only.js';
import { PERSON_SELECT } from '../common/person-summary.response.js';
import type { Prisma } from '../generated/prisma/client.js';
import { remainingClawbackPaise } from './payout-clawback-offset.js';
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
  nettedAdjustment: { select: { payout: { select: { code: true } } } },
  offsets: {
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    select: {
      id: true,
      offsetPaise: true,
      balanceAfterPaise: true,
      createdAt: true,
      payout: { select: { code: true } },
      by: { select: PERSON_SELECT },
    },
  },
} satisfies Prisma.VendorPayoutLiabilitySelect;

type LiabilityRow = Prisma.VendorPayoutLiabilityGetPayload<{
  select: typeof LIABILITY_SELECT;
}>;

export function liabilityResponse(
  row: LiabilityRow,
): VendorPayoutLiabilityResponse {
  const {
    droppedOn,
    createdAt,
    decidedAt,
    recoveredAt,
    nettedAdjustment,
    offsets,
    ...rest
  } = row;
  return {
    ...rest,
    nettedIntoPayoutCode: nettedAdjustment?.payout.code ?? null,
    remainingPaise: recoveredAt
      ? 0
      : remainingClawbackPaise(rest.clawbackPaise, offsets),
    offsets: offsets.map((o) => ({
      id: o.id,
      payoutCode: o.payout.code,
      offsetPaise: o.offsetPaise,
      balanceAfterPaise: o.balanceAfterPaise,
      at: o.createdAt.toISOString(),
      by: o.by,
    })),
    droppedOn: fromDbDate(droppedOn) as string,
    recordedAt: createdAt.toISOString(),
    decidedAt: decidedAt?.toISOString() ?? null,
    recoveredAt: recoveredAt?.toISOString() ?? null,
  };
}

/**
 * A drop inside the replacement period nobody has answered yet (T-1081, D-926): the payout was stamped when its candidate
 * left Joined for Dropped inside the period, it still stands, and no liability (decided or not) is on it. The one filter
 * behind the list's `liabilityToRecord`, the row flag and the dashboard alert, so the three counts agree.
 */
export const LIABILITY_TO_RECORD_WHERE: Prisma.VendorPayoutWhereInput = {
  droppedInPeriodOn: { not: null },
  status: { not: 'CANCELLED' },
  liabilities: { none: {} },
};

/** A payout's human code for a sentence (`VPY-0001`). */
export function vendorPayoutCode(code: number): string {
  return `VPY-${String(code).padStart(4, '0')}`;
}
