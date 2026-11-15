import type { VendorPayoutKind } from '@fa/shared';
import { addDays } from '../common/date-only.js';

/** Days after the client's receipt that the vendor or recruiter payout falls due (T-1651, Excel FLOW-047). */
export const RECEIPT_PAYOUT_DAYS = 7;

/** What an invoice has collected, as integer paise. `offsetPaise` is credit notes and write-offs: not money. */
export type InvoiceCollection = {
  totalPaise: number;
  settledPaise: number;
  offsetPaise: number;
};

/**
 * The part of a payout the client's receipts so far release (T-1651, FLOW-046): the owed amount times the share of the
 * invoice collected in cash and TDS, with credit notes and write-offs taken out of both sides, rounded down so a
 * payout is never overpaid, and never above what is owed. Zero when nothing is owed or nothing is collected.
 */
export function releasablePaise(
  owedPaise: number,
  invoice: InvoiceCollection,
  rate: { kind: VendorPayoutKind; basisPoints: number | null } = {
    kind: 'FLAT',
    basisPoints: null,
  },
): number {
  const due = invoice.totalPaise - invoice.offsetPaise;
  const collected = invoice.settledPaise - invoice.offsetPaise;
  if (owedPaise <= 0 || due <= 0 || collected <= 0) return 0;
  if (collected >= due) return owedPaise;
  // BigInt: owed and collected are each up to about 2.1 billion paise, so the product can pass 2^53.
  if (rate.kind === 'PERCENT_OF_CTC' && rate.basisPoints !== null) {
    // T-1729: a percent payout is paid from the amount received, so the share is not applied twice.
    const fromReceipt = Number(
      (BigInt(collected) * BigInt(rate.basisPoints)) / 10000n,
    );
    return Math.min(owedPaise, fromReceipt);
  }
  return Number((BigInt(owedPaise) * BigInt(collected)) / BigInt(due));
}

/** The day a receipt's payout falls due: the receipt date plus 7 days (`YYYY-MM-DD`). */
export function receiptDueOn(receivedOn: string): string {
  return addDays(receivedOn, RECEIPT_PAYOUT_DAYS);
}
