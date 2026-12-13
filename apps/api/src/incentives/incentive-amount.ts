import { MAX_INCENTIVE_BASIS_POINTS, MAX_INCENTIVE_PAISE } from '@fa/shared';
import { addDays } from '../common/date-only.js';
import {
  receiptDueOn,
  type InvoiceReceipt,
} from '../vendor-payouts/payout-release.js';

/** One tier of a slab rule: from this many joinings in a month, each joining pays `amountPaise`. */
export type SlabTier = { fromJoinings: number; amountPaise: number };

/**
 * What an incentive pays for one joining under a percent rule (T-783, D-119): the fee billed to the
 * client times the basis points over 10,000, rounded half up to the paisa. The one place a share of
 * a fee becomes money; never compute it another way, never in the web app.
 */
export function percentOfFeePaise(
  feePaise: number,
  basisPoints: number,
): number {
  return Math.floor(
    (feePaise * basisPoints + MAX_INCENTIVE_BASIS_POINTS / 2) /
      MAX_INCENTIVE_BASIS_POINTS,
  );
}

/**
 * The part of one invoice line's fee the client has actually paid (T-2155, D-22155b): the line's fee times the cash and
 * TDS received over the invoice total (GST included on both sides, so the share is the same before GST), rounded down.
 * Credit notes and write-offs (`offsetPaise`) settle an invoice but are not money, so they are left out. BigInt: a fee
 * and an invoice total are each up to about 2.1 billion paise.
 */
export function receivedFeePaise(
  linePaise: number,
  invoice: { totalPaise: number; settledPaise: number; offsetPaise: number },
): number {
  const cash = Math.min(
    invoice.totalPaise,
    invoice.settledPaise - invoice.offsetPaise,
  );
  if (linePaise <= 0 || invoice.totalPaise <= 0 || cash <= 0) return 0;
  return Number(
    (BigInt(linePaise) * BigInt(cash)) / BigInt(invoice.totalPaise),
  );
}

/**
 * The per-joining rate a month's joinings earn under a slab (D-119): the tier with the highest
 * `fromJoinings` not above `count`. Reaching a tier raises the rate for all of the month's
 * joinings, not only those above the threshold. `null` below the first tier.
 */
export function slabRatePaise(
  tiers: readonly SlabTier[],
  count: number,
): number | null {
  let rate: number | null = null;
  let from = 0;
  for (const tier of tiers) {
    if (tier.fromJoinings <= count && tier.fromJoinings > from) {
      rate = tier.amountPaise;
      from = tier.fromJoinings;
    }
  }
  return rate;
}

/** What a slab pays: the tier's rate for every joining of the month; `null` when it would not fit an `Int`. */
export function slabAmountPaise(
  ratePaise: number,
  count: number,
): number | null {
  const total = ratePaise * count;
  return total <= MAX_INCENTIVE_PAISE ? total : null;
}

/** A live row of a slab month (a slab rule's person and month, or a closure-slab term's joining) as a top-up reads it. */
export type HeldSlabRow = {
  status: string;
  amountPaise: number;
  amountBeforeDropPaise: number | null;
  heldAt: Date | null;
  topUpSeq: number;
};

/** What a slab top-up writes: the missing amount on the next free `topUpSeq` key. */
export type SlabTopUp = { amountPaise: number; topUpSeq: number };

/**
 * The top-up a slab month owes once its count has grown (D-22464, like the vendor `settleSlabMonth`): `targetPaise`
 * (what the month, or one joining of a closure-slab term, pays at the tier the full count now reaches) less what the live
 * rows (pending, approved, paid) already pay, on the key one past the last row's, so two sweeps at once raise it once.
 * `null` when nothing is held (the caller raises the first row), when the rows pay as much or more (the rate only goes
 * up: a leaver never lowers a month), when a row was rejected or cancelled by hand (that month is decided), and when a
 * row is held or cut by a drop (the drop rule owns it). Lapsed rows count nowhere.
 */
export function slabTopUp(
  targetPaise: number,
  rows: readonly HeldSlabRow[],
): SlabTopUp | null {
  const live = rows.filter((r) => r.status !== 'LAPSED');
  if (live.length === 0) return null;
  let paid = 0;
  let lastSeq = 0;
  for (const row of live) {
    if (row.status === 'REJECTED' || row.status === 'CANCELLED') return null;
    if (row.heldAt !== null || row.amountBeforeDropPaise !== null) return null;
    paid += row.amountPaise;
    if (row.topUpSeq > lastSeq) lastSeq = row.topUpSeq;
  }
  const amountPaise = targetPaise - paid;
  return amountPaise >= 1 ? { amountPaise, topUpSeq: lastSeq + 1 } : null;
}

/** The day an incentive falls due: the joining date plus the client's billing days (none = the joining date). */
export function incentiveDueOn(
  joiningDay: string,
  billingDays: number | null,
): string {
  return addDays(joiningDay, billingDays ?? 0);
}

/** One client receipt day's part of a receipts-basis incentive (T-2333, D-22333). */
export type ReceiptShare = {
  /** `YYYY-MM-DD` the client paid. */
  receivedOn: string;
  /** `YYYY-MM-DD`: `receivedOn` plus 7 days (FLOW-047). */
  dueOn: string;
  /** The part of the invoice line's fee this receipt day adds to the share received. */
  feePaise: number;
  /** The part of the incentive this receipt day releases (never negative). */
  amountPaise: number;
};

/**
 * A receipts-basis incentive released receipt by receipt (T-2333, FLOW-046/047), as `releaseSchedule` does for a vendor
 * payout: each receipt day adds its cash and TDS to what was collected before it; `receivedFeePaise` on the running total
 * gives the share of the line's fee received so far and `amountOf` turns that fee into the incentive, so the parts
 * add up to what the total received pays, never more (floor-rounded, over-collection capped, credit notes and write-offs
 * left out). Each part falls due 7 days after its receipt. Receipts in any order; one part per day.
 */
export function receiptsReleaseSchedule(
  linePaise: number,
  invoice: { totalPaise: number; offsetPaise: number },
  receipts: readonly InvoiceReceipt[],
  amountOf: (receivedFeePaise: number) => number,
): ReceiptShare[] {
  const byDay = new Map<string, number>();
  for (const r of receipts) {
    byDay.set(r.receivedOn, (byDay.get(r.receivedOn) ?? 0) + r.paise);
  }
  let collected = 0;
  let feeBefore = 0;
  let amountBefore = 0;
  return [...byDay.keys()].sort().map((receivedOn) => {
    collected += byDay.get(receivedOn) ?? 0;
    const fee = Math.max(
      feeBefore,
      receivedFeePaise(linePaise, {
        totalPaise: invoice.totalPaise,
        settledPaise: collected + invoice.offsetPaise,
        offsetPaise: invoice.offsetPaise,
      }),
    );
    const amount = Math.max(amountBefore, amountOf(fee));
    const share = {
      receivedOn,
      dueOn: receiptDueOn(receivedOn),
      feePaise: fee - feeBefore,
      amountPaise: amount - amountBefore,
    };
    feeBefore = fee;
    amountBefore = amount;
    return share;
  });
}

/** A live receipts row a person already holds on a joining: its receipt day key and what it pays. */
export type HeldReceiptRow = {
  /** `YYYY-MM-DD`, the row's `receiptOn` (its unique day key). */
  receiptOn: string;
  amountPaise: number;
  feePaise: number;
};

/** One receipts row to raise: `receiptOn` is its unique day key, `dueOn` the receipt day it releases plus 7. */
export type ReceiptRaise = {
  receiptOn: string;
  dueOn: string;
  feePaise: number;
  amountPaise: number;
};

/**
 * The receipts rows still to raise for one joining and person (T-2333, D-22333), so the rows always add up to what the
 * money received pays (`receiptsReleaseSchedule`), exactly once and never more. What is owed is the schedule's total
 * less every live row held (by amount, not by day). A receipt day with no row raises its own part (capped at what is
 * still owed). A day that already holds a row but has grown since (a second receipt the same India day) cannot get a
 * second row on that day (unique `receiptOn`) and its raised row may be approved or paid, so the rest owed is raised as
 * one row keyed on the first free day after the newest held receipt day, due that receipt day plus 7. A part whose own
 * fee or amount is below one paisa is passed through for the caller's `noFee` count.
 */
export function unraisedReceiptShares(
  parts: readonly ReceiptShare[],
  held: readonly HeldReceiptRow[],
): ReceiptRaise[] {
  const taken = new Set(held.map((r) => r.receiptOn));
  const days = new Set(parts.map((p) => p.receivedOn));
  let owed =
    parts.reduce((sum, p) => sum + p.amountPaise, 0) -
    held.reduce((sum, r) => sum + r.amountPaise, 0);
  let feeOwed =
    parts.reduce((sum, p) => sum + p.feePaise, 0) -
    held.reduce((sum, r) => sum + r.feePaise, 0);
  const out: ReceiptRaise[] = [];
  let lastTaken: ReceiptShare | undefined;
  for (const part of parts) {
    if (taken.has(part.receivedOn)) {
      lastTaken = part;
      continue;
    }
    if (part.feePaise < 1 || part.amountPaise < 1) {
      out.push({
        receiptOn: part.receivedOn,
        dueOn: part.dueOn,
        feePaise: part.feePaise,
        amountPaise: part.amountPaise,
      });
      continue;
    }
    const amountPaise = Math.min(part.amountPaise, owed);
    if (amountPaise < 1) continue;
    const feePaise = Math.max(0, Math.min(part.feePaise, feeOwed));
    out.push({
      receiptOn: part.receivedOn,
      dueOn: part.dueOn,
      feePaise,
      amountPaise,
    });
    owed -= amountPaise;
    feeOwed -= feePaise;
  }
  if (owed >= 1 && lastTaken) {
    let key = addDays(lastTaken.receivedOn, 1);
    while (taken.has(key) || days.has(key)) key = addDays(key, 1);
    out.push({
      receiptOn: key,
      dueOn: lastTaken.dueOn,
      feePaise: Math.max(0, feeOwed),
      amountPaise: owed,
    });
  }
  return out;
}
