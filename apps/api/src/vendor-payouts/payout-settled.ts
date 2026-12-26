import { ConflictException } from '@nestjs/common';
import type { Prisma } from '../generated/prisma/client.js';
import { PAYOUT_CHANGED } from './payout-sync.js';

/**
 * The columns that make a payout `PAID` when what it owes comes down to what is already paid (T-851 a liability, T-2545 a
 * seat share), with no new payment: the latest payment in force's date, method, references and payer, and the TDS of all of
 * them, as `markPaid` copies them. A payout with money paid always has one; without it the write is refused.
 */
export async function paidInFullData(
  tx: Pick<Prisma.TransactionClient, 'vendorPayoutPayment'>,
  payoutId: string,
) {
  const latest = await tx.vendorPayoutPayment.findFirst({
    where: { payoutId, reversedAt: null },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    select: {
      paidOn: true,
      method: true,
      reference: true,
      vendorInvoiceNo: true,
      paidById: true,
    },
  });
  const tds = await tx.vendorPayoutPayment.aggregate({
    where: { payoutId, reversedAt: null },
    _sum: { tdsPaise: true },
  });
  if (!latest) {
    throw new ConflictException(PAYOUT_CHANGED);
  }
  return {
    status: 'PAID',
    ...latest,
    tdsPaise: tds._sum.tdsPaise ?? 0,
  } as const satisfies Prisma.VendorPayoutUncheckedUpdateInput;
}
