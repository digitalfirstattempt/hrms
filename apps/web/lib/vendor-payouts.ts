import type { VendorPayoutKind } from "@fa/shared";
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
