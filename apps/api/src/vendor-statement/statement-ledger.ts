import {
  VENDOR_STATEMENT_LINE_KINDS,
  type VendorStatementLineKind,
} from '@fa/shared';
import type {
  VendorStatementLine,
  VendorStatementTotals,
} from './dto/vendor-statement.response.js';

/**
 * A line before its running balance is known. `at` is when the line's record was made (ms since epoch): it orders the
 * lines of one day and kind (T-2401) and never leaves the ledger.
 */
export type LedgerLine = Omit<VendorStatementLine, 'balancePaise'> & {
  at: number;
};

const KIND_ORDER = new Map<VendorStatementLineKind, number>(
  VENDOR_STATEMENT_LINE_KINDS.map((kind, index) => [kind, index]),
);

/**
 * Oldest day first; within a day the order of `VENDOR_STATEMENT_LINE_KINDS` (TDS before the payment), then creation
 * order (T-2401: a later 'undo bonus' never lists before its 'bonus'), then by key.
 */
function byDay(a: LedgerLine, b: LedgerLine): number {
  if (a.date !== b.date) return a.date < b.date ? -1 : 1;
  const kinds = (KIND_ORDER.get(a.kind) ?? 0) - (KIND_ORDER.get(b.kind) ?? 0);
  if (kinds !== 0) return kinds;
  if (a.at !== b.at) return a.at - b.at;
  return a.key < b.key ? -1 : a.key > b.key ? 1 : 0;
}

/**
 * The statement of a date range (T-853, D-238) from every line a vendor has: the opening balance is
 * the money lines before `from`, the lines of the range come back oldest first each with the
 * balance after it, and the totals are over the whole range. `from` or `to` null leaves that end
 * open. `openClawbackPaise` is every claw-back up to `to` less what was recovered, before `from` too (T-2508). Money lines are earnings (positive), adjustments (either way) and cancellations, TDS and payments (negative).
 */
export function buildLedger(
  lines: LedgerLine[],
  from: string | null,
  to: string | null,
): { lines: VendorStatementLine[]; totals: VendorStatementTotals } {
  const sorted = [...lines].sort(byDay);
  const totals: VendorStatementTotals = {
    submissionsCount: 0,
    joiningsCount: 0,
    ticketsCount: 0,
    openingPaise: 0,
    earningsPaise: 0,
    deductionsPaise: 0,
    paidPaise: 0,
    closingPaise: 0,
    openClawbackPaise: 0,
  };
  const inRange: VendorStatementLine[] = [];
  let balance = 0;
  for (const line of sorted) {
    if (to !== null && line.date > to) break;
    const amount = line.amountPaise ?? 0;
    if (line.kind === 'LIABILITY' || line.kind === 'RECOVERY') {
      totals.openClawbackPaise -= amount;
    }
    if (from !== null && line.date < from) {
      balance += amount;
      totals.openingPaise = balance;
      continue;
    }
    balance += amount;
    inRange.push({
      key: line.key,
      date: line.date,
      kind: line.kind,
      candidate: line.candidate,
      code: line.code,
      detail: line.detail,
      amountPaise: line.amountPaise,
      balancePaise: balance,
    });
    switch (line.kind) {
      case 'SUBMISSION':
        totals.submissionsCount += 1;
        break;
      case 'JOINING':
        totals.joiningsCount += 1;
        break;
      case 'TICKET':
        totals.ticketsCount += 1;
        break;
      case 'EARNING':
        totals.earningsPaise += amount;
        break;
      case 'ADJUSTMENT':
        if (amount >= 0) totals.earningsPaise += amount;
        else totals.deductionsPaise -= amount;
        break;
      case 'CANCELLATION':
      case 'LIABILITY':
      case 'RECOVERY': // a recovery is positive, so it takes the liability back off the deductions
      case 'TDS':
        totals.deductionsPaise -= amount;
        break;
      case 'PAYMENT':
        totals.paidPaise -= amount;
        break;
    }
  }
  totals.closingPaise = balance;
  return { lines: inRange, totals };
}
