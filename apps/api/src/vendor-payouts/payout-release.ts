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

/** One client receipt day on the invoice: the cash and TDS allocated to it that day, in paise. */
export type InvoiceReceipt = { receivedOn: string; paise: number };

/** What one receipt day releases of a payout and when that part falls due (T-1711, FLOW-046/047). */
export type ReceiptRelease = {
  /** `YYYY-MM-DD` the client paid. */
  receivedOn: string;
  /** `YYYY-MM-DD`: `receivedOn` plus 7 days. */
  dueOn: string;
  /** The part of the payout this receipt releases (never negative). */
  releasedPaise: number;
  /** What the receipts up to and including this one release together. */
  cumulativePaise: number;
};

/**
 * The payout's release, receipt by receipt (T-1711): each receipt day adds the cash and TDS paid that day to what was
 * collected before it, and `releasablePaise` on the running total gives what is released so far; the difference from
 * the day before is that receipt's part, due 7 days after it. Credit notes and write-offs (`offsetPaise`) are counted
 * as they stand now. Derived from the receipts, never stored (D-2220). Receipts in any order; one row per day.
 */
export function releaseSchedule(
  owedPaise: number,
  invoice: { totalPaise: number; offsetPaise: number },
  receipts: readonly InvoiceReceipt[],
  rate: { kind: VendorPayoutKind; basisPoints: number | null } = {
    kind: 'FLAT',
    basisPoints: null,
  },
): ReceiptRelease[] {
  const byDay = new Map<string, number>();
  for (const r of receipts) {
    byDay.set(r.receivedOn, (byDay.get(r.receivedOn) ?? 0) + r.paise);
  }
  const days = [...byDay.keys()].sort();
  let collected = 0;
  let before = 0;
  return days.map((receivedOn) => {
    collected += byDay.get(receivedOn) ?? 0;
    const cumulativePaise = releasablePaise(
      owedPaise,
      {
        totalPaise: invoice.totalPaise,
        settledPaise: collected + invoice.offsetPaise,
        offsetPaise: invoice.offsetPaise,
      },
      rate,
    );
    const releasedPaise = Math.max(0, cumulativePaise - before);
    before = Math.max(before, cumulativePaise);
    return {
      receivedOn,
      dueOn: receiptDueOn(receivedOn),
      releasedPaise,
      cumulativePaise,
    };
  });
}
