/**
 * The money rules of a claw-back taken off later payouts in parts (T-2303, D-22303). Pure, integer paise, so the service
 * and its unit spec share one definition.
 */

/** What is still to take back: the claw-back less every step so far, never below 0. */
export function remainingClawbackPaise(
  clawbackPaise: number | null,
  offsets: readonly { offsetPaise: number }[],
): number {
  const taken = offsets.reduce((sum, o) => sum + o.offsetPaise, 0);
  return Math.max((clawbackPaise ?? 0) - taken, 0);
}

/**
 * The open claw-back as the lists show it: 0 once recovered (by hand or by the last offset), else what is left after the
 * offsets.
 */
export function openClawbackPaise(row: {
  clawbackPaise: number | null;
  recoveredAt: Date | null;
  offsets: readonly { offsetPaise: number }[];
}): number {
  return row.recoveredAt
    ? 0
    : remainingClawbackPaise(row.clawbackPaise, row.offsets);
}

/**
 * How much a payout can take: what it owes above what is paid, less one paisa so it stays owed above paid (the payout
 * CHECKs keep a `DUE` payout owing more than it has paid). Never negative.
 */
export function offsetRoomPaise(payout: {
  amountPaise: number;
  adjustmentPaise: number;
  paidPaise: number;
}): number {
  return Math.max(
    payout.amountPaise + payout.adjustmentPaise - payout.paidPaise - 1,
    0,
  );
}

/** The part of the remaining claw-back one payout takes now: what fits, never more than is left. */
export function offsetAmountPaise(
  remainingPaise: number,
  roomPaise: number,
): number {
  return Math.max(Math.min(remainingPaise, roomPaise), 0);
}

/** One approved liability of a vendor, with what the open-balance helper needs (T-2320). */
export interface VendorLiabilityBalanceRow {
  id: string;
  payoutId: string;
  clawbackPaise: number | null;
  recoveredAt: Date | null;
  offsets: readonly { offsetPaise: number }[];
}

/**
 * The claw-back a vendor still owes across its approved, unrecovered liabilities, as offered on a new due payout
 * (T-2320, D-22320): the sum of every open balance, and the oldest liability with a balance to net from. The payout
 * itself is left out (a payout never nets against its own liability). Rows come oldest first; nothing is deducted.
 */
export function vendorOpenClawback(
  rows: readonly VendorLiabilityBalanceRow[],
  targetPayoutId: string,
): { openPaise: number; liabilityId: string | null } {
  let openPaise = 0;
  let liabilityId: string | null = null;
  for (const row of rows) {
    if (row.payoutId === targetPayoutId) continue;
    const open = openClawbackPaise(row);
    if (open <= 0) continue;
    openPaise += open;
    liabilityId ??= row.id;
  }
  return { openPaise, liabilityId };
}
