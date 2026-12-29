import { INCENTIVE_RULE_KIND_LABEL, PAYMENT_METHOD_LABEL, type IncentiveRuleKind } from "@fa/shared";
import { basisPointsToPercentText } from "@/lib/deductions";
import { formatBusinessDate } from "@/lib/datetime";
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
