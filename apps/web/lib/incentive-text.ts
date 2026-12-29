import { INCENTIVE_RULE_KIND_LABEL, type IncentiveRuleKind } from "@fa/shared";
import type { components } from "@/lib/api/schema";
import { formatBusinessDate, notDueText } from "@/lib/datetime";
import { basisPointsToPercentText } from "@/lib/deductions";
import { formatPaise } from "@/lib/money";

/** How an incentive was worked out and when it falls due, in words: the Incentives page and the candidate's Payout & incentive tab (T-2138). */

type IncentiveTerms = {
  kind: IncentiveRuleKind;
  basisPoints: number | null;
  ratePaise: number | null;
  feePaise: number | null;
  joiningCount: number | null;
  /** 0 on a slab month's first row; above 0 on a top-up raised when a late joining lifted the tier (D-22464). */
  topUpSeq?: number;
};

/**
 * How an incentive was worked out, in words: "₹5,000 per joining", "10% of ₹50,000" or "3 joinings × ₹1,500". A slab
 * top-up row pays only the difference, so it reads "Top-up to 4 joinings × ₹2,000".
 */
export function describeIncentive(terms: IncentiveTerms): string {
  const text = describeTerms(terms);
  return terms.topUpSeq ? `Top-up to ${text.charAt(0).toLowerCase()}${text.slice(1)}` : text;
}

function describeTerms({ kind, basisPoints, ratePaise, feePaise, joiningCount }: IncentiveTerms): string {
  if (kind === "SLAB") return joiningCount !== null && ratePaise !== null ? `${joiningCount} joinings × ${formatPaise(ratePaise)}` : INCENTIVE_RULE_KIND_LABEL[kind];
  if (kind === "PERCENT_OF_FEE") {
    if (basisPoints === null) return INCENTIVE_RULE_KIND_LABEL[kind];
    const share = `${basisPointsToPercentText(basisPoints)}%`;
    return feePaise === null ? `${share} of the fee` : `${share} of ${formatPaise(feePaise)}`;
  }
  return ratePaise === null ? INCENTIVE_RULE_KIND_LABEL[kind] : `${formatPaise(ratePaise)} per joining`;
}

/**
 * When an incentive falls due (T-2563), in the words of Lineups (`notDueText`): "Once the client pays" or "On hold", with
 * the day by the terms beside it; else the due day alone.
 */
export function incentiveDueText({ payoutBucket, dueOn }: Pick<components["schemas"]["IncentiveResponse"], "payoutBucket" | "dueOn">): { due: string; terms: string | null } {
  const day = formatBusinessDate(dueOn);
  const waits = notDueText(payoutBucket);
  return waits === null ? { due: day, terms: null } : { due: waits, terms: `By terms: ${day}` };
}
