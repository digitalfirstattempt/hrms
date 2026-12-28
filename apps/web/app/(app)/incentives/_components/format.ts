import { INCENTIVE_RULE_KIND_LABEL, PAYMENT_METHOD_LABEL, type IncentiveRuleKind } from "@fa/shared";
import { basisPointsToPercentText } from "@/lib/deductions";
import { formatBusinessDate, notDueText } from "@/lib/datetime";
import { formatPaise } from "@/lib/money";
import { payslipCode } from "../../payroll/_components/format";
import type { Incentive } from "./queries";

type RuleTerms = {
  kind: IncentiveRuleKind;
  amountPaise: number | null;
  basisPoints: number | null;
  slabs: { fromJoinings: number; amountPaise: number }[];
  /** A percent rule paid on the fee the client actually paid (T-2155). */
  onReceipts?: boolean;
};

/** What a rule pays, in words: "₹5,000 per joining", "10% of the fee" or "3+ joinings a month: ₹1,500 each · 5+: ₹2,000 each". */
export function describeRule({ kind, amountPaise, basisPoints, slabs, onReceipts }: RuleTerms): string {
  if (kind === "PER_JOINING") return amountPaise === null ? INCENTIVE_RULE_KIND_LABEL[kind] : `${formatPaise(amountPaise)} per joining`;
  if (kind === "PERCENT_OF_FEE") return basisPoints === null ? INCENTIVE_RULE_KIND_LABEL[kind] : `${basisPointsToPercentText(basisPoints)}% of the fee${onReceipts ? " received" : ""}`;
  return slabs.map((tier, i) => `${tier.fromJoinings}+${i === 0 ? " joinings a month" : ""}: ${formatPaise(tier.amountPaise)} each`).join(" · ");
}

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
export function incentiveDueText({ payoutBucket, dueOn }: Pick<Incentive, "payoutBucket" | "dueOn">): { due: string; terms: string | null } {
  const day = formatBusinessDate(dueOn);
  const waits = notDueText(payoutBucket);
  return waits === null ? { due: day, terms: null } : { due: waits, terms: `By terms: ${day}` };
}

/**
 * How and when a paid incentive was paid (T-2563): the hand payment's day, method and reference, or the payslip with the
 * bank day that completed it. A payslip not paid out in full says so and names no day; one whose net was nothing has no day.
 */
export function incentivePaidText({ payslip, paidOn, method, reference }: Pick<Incentive, "payslip" | "paidOn" | "method" | "reference">): string {
  if (!payslip) return [paidOn && formatBusinessDate(paidOn), method && PAYMENT_METHOD_LABEL[method], reference].filter(Boolean).join(" · ");
  const on = `On payslip ${payslipCode(payslip.code)}`;
  if (payslip.state === "PENDING") return `${on} · not paid out yet`;
  if (payslip.state === "PART_PAID") return `${on} · only part paid out so far`;
  return payslip.paidOn ? `${on} · paid on ${formatBusinessDate(payslip.paidOn)}` : on;
}
