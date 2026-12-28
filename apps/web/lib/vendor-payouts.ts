import type { PayoutTermKind, VendorEarningsBucket, VendorPayoutKind, VendorPayoutWait } from "@fa/shared";
import { basisPointsToPercentText } from "@/lib/deductions";
import { formatBusinessDate } from "@/lib/datetime";
import { formatPaise } from "@/lib/money";

/** When a payout falls due, in words: "due on the joining day", "due 1 day after joining", "due 30 days after joining". */
export function describePayoutDays(days: number): string {
  if (days === 0) return "due on the joining day";
  return `due ${days} ${days === 1 ? "day" : "days"} after joining`;
}

/**
 * A vendor's payout terms, or the terms a payout was raised under, in words: "8.33% of CTC, due 30
 * days after joining" or "₹5,000 flat, due on the joining day". `null` when none are agreed. The
 * web only words them; every amount is the API's (T-702, D-100).
 */
export function describePayoutTerms(terms: { kind: VendorPayoutKind | null; basisPoints: number | null; flatPaise: number | null; days: number | null }): string | null {
  const { kind, basisPoints, flatPaise, days } = terms;
  if (kind === null) return null;
  const rate = kind === "PERCENT_OF_CTC" ? (basisPoints === null ? null : `${basisPointsToPercentText(basisPoints)}% of CTC`) : flatPaise === null ? null : `${formatPaise(flatPaise)} flat`;
  if (rate === null) return null;
  return days === null ? rate : `${rate}, ${describePayoutDays(days)}`;
}

/** The replacement period on a payout, in words: "Replacement period ends 3 Mar 2027"; `null` when it has none (T-2308). */
export function describeReplacementEnd(endsOn: string | null): string | null {
  return endsOn === null ? null : `Replacement period ends ${formatBusinessDate(endsOn)}`;
}

/**
 * A job's replacement days in words for the portal (T-2491): "Replacement period: 30 days after joining"; `null` when the
 * job has none or the API did not send them (it sends them with the vendor's own term only).
 */
export function describeReplacementDays(days: number | null | undefined): string | null {
  if (days == null) return null;
  return `Replacement period: ${dayCount(days)} after joining`;
}

/**
 * The note under a due payout still held by its replacement period: "Eligible from 2 Feb 2027 (replacement period)";
 * `null` once the period is over or when it has none. `overFrom` is the API's `replacementOverFrom` (T-2439, D-22439):
 * the web never compares `replacementEndsOn` by hand, so the end day itself still shows the note.
 */
export function replacementEligibleNote(overFrom: string | null, today: string): string | null {
  if (overFrom === null || overFrom <= today) return null;
  return `Eligible from ${formatBusinessDate(overFrom)} (replacement period)`;
}

/** The API's `PortalPayoutLiability`, the fields the lines below read. */
type PortalLiabilityFacts = { reasonLabel: string; droppedOn: string; amountPaise: number; heldBackPaise: number; clawbackPaise: number; clawbackOpenPaise: number; recoveredOn: string | null };

/**
 * What the vendor is told about an approved replacement liability on a payout (T-1083, D-510): the headline (reason
 * and amount) and one line saying how it was settled. Prints the API's numbers, never works one out.
 */
export function portalLiabilityText(liability: PortalLiabilityFacts): { headline: string; detail: string | null } {
  const parts: string[] = [];
  if (liability.heldBackPaise > 0) parts.push(`${formatPaise(liability.heldBackPaise)} held back from this payout`);
  if (liability.recoveredOn) parts.push(`${formatPaise(liability.clawbackPaise)} refunded on ${formatBusinessDate(liability.recoveredOn)}`);
  else if (liability.clawbackOpenPaise > 0) parts.push(`${formatPaise(liability.clawbackOpenPaise)} to refund`);
  return {
    headline: `${liability.reasonLabel} on ${formatBusinessDate(liability.droppedOn)}: ${formatPaise(liability.amountPaise)} liability`,
    detail: parts.length > 0 ? parts.join(" · ") : null,
  };
}

/** The API's `PortalPayoutTermResponse`, the fields the lines below read. */
type JobPayoutTermFacts = { kind: PayoutTermKind; amountPaise: number | null; basisPoints: number | null; slabs: readonly { fromJoinings: number; amountPaise: number }[] | null };

/**
 * What a vendor is paid on one job, in words (T-2412c): "₹12,345.67 per joining", "8.5% of the fee received", or one
 * line per slab tier, lowest first: "From 5 joinings: ₹2,000 each". Empty when the term lacks the field of its kind.
 * Words only the vendor's own term; the client fee and margin never reach the portal.
 */
export function describeJobPayoutTerm(term: JobPayoutTermFacts): string[] {
  if (term.kind === "FLAT_PER_JOINING") return term.amountPaise === null ? [] : [`${formatPaise(term.amountPaise)} per joining`];
  if (term.kind === "PERCENT_OF_REVENUE") return term.basisPoints === null ? [] : [`${basisPointsToPercentText(term.basisPoints)}% of the fee received`];
  return [...(term.slabs ?? [])]
    .sort((a, b) => a.fromJoinings - b.fromJoinings)
    .map((t) => `From ${t.fromJoinings} ${t.fromJoinings === 1 ? "joining" : "joinings"}: ${formatPaise(t.amountPaise)} each`);
}

/** Days as a count: "1 day", "60 days"; `0` is a value. The vendor's payment days on its Lineups and job card (T-2561). */
export function dayCount(days: number): string {
  return days === 1 ? "1 day" : `${days} days`;
}

/** A share-of-the-fee payout with no amount yet, in place of a dash (T-2561, D-22561). It names no percent and no fee. */
export const PAYOUT_AWAITS_INVOICE = "Amount set once the client is invoiced";

/** The API's status of a payout (`payoutStanding`), the fields the lines below read. */
type PayoutStandingFacts = { bucket: VendorEarningsBucket | null; payableOn: string | null; waitsFor: VendorPayoutWait | null };

/** What an Expected payout waits for, in words (T-2508); `payableOn` is known only for the replacement period. */
export function payoutWaitText(waitsFor: VendorPayoutWait | null, payableOn: string | null): string {
  if (waitsFor === "REPLACEMENT_PERIOD") return `Due ${formatBusinessDate(payableOn)}, after the replacement period`;
  return waitsFor === "REVIEW" ? "Once its review is done" : "Once the client pays";
}

/**
 * When an unpaid payout is due (T-2412, T-2507, T-2508), from the API's `bucket`, `payableOn` (the day the released part
 * falls due) and `waitsFor`. The one wording on the vendor's Payouts page and every staff payout row and sheet.
 */
export function payoutDueDay({ bucket, payableOn, waitsFor }: PayoutStandingFacts): string {
  switch (bucket) {
    case "OVERDUE":
      return `Due since ${formatBusinessDate(payableOn)}`;
    case "DUE":
      return `Due ${formatBusinessDate(payableOn)}`;
    case "EXPECTED":
      return payoutWaitText(waitsFor, payableOn);
    case "HELD":
      return "On hold, not due yet";
    case "RECEIVED":
      return "Nothing left to pay";
    case null:
      return "No payment due";
  }
}

/**
 * The split of a payout the client paid for only in part (T-2508): "₹5,000 due now · ₹5,000 once the client pays";
 * `null` when all of it stands at one place, where the amount and the due day say enough.
 */
export function payoutSplitText({ payablePaise, expectedPaise }: { payablePaise: number | null; expectedPaise: number | null }): string | null {
  if (!payablePaise || !expectedPaise) return null;
  return `${formatPaise(payablePaise)} due now · ${formatPaise(expectedPaise)} once the client pays`;
}

/** The stored `dueOn`, always named: only the earliest day by the vendor's terms, never the day a payout is due (T-2507). */
export function payoutTermsDay(dueOn: string): string {
  return `By terms: ${formatBusinessDate(dueOn)}`;
}

/** `payoutDueDay` as one line, with the terms' day while no due day is known. */
export function payoutDueText(payout: PayoutStandingFacts & { dueOn: string }): string {
  return payout.bucket === "EXPECTED" && payout.payableOn === null ? `${payoutDueDay(payout)} · ${payoutTermsDay(payout.dueOn)}` : payoutDueDay(payout);
}
