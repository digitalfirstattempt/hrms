import type { DepositEntryKind } from '@fa/shared';

/**
 * The signed effect of a ledger row on the balance (T-907, D-313): RECEIVED adds, OFFSET, REFUND and FORFEIT
 * take away. A REVERSAL has no sign of its own; it takes the opposite of the row it undoes (`reversalDelta`).
 */
export function entryDelta(
  kind: Exclude<DepositEntryKind, 'REVERSAL'>,
  amountPaise: number,
): number {
  return kind === 'RECEIVED' ? amountPaise : -amountPaise;
}

export function reversalDelta(undoneDeltaPaise: number): number {
  return -undoneDeltaPaise;
}
