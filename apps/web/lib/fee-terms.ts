import { feeBasisPhrase, requirementFeeBasisPhrase, STAFFING_FEE_BASE_LABEL, type FeeMilestone, type FeeSlab, type RequirementSalaryBasis } from "@fa/shared";
import type { components } from "@/lib/api/schema";
import { basisPointsToPercentInput, formatPaise } from "@/lib/money";

/** The fee terms billing uses for a client (`billingTermsFor` in the API, T-2507). */
export type BillingTerms = components["schemas"]["BillingTermsResponse"];
type Terms = Pick<BillingTerms, "model" | "feePaise" | "feeBasisPoints" | "feeBase">;

export const percent = (bps: number) => `${basisPointsToPercentInput(bps)}%`;

/**
 * A client's fee in one line ("10% of monthly CTC", "₹1,500 per head, per month"): the one wording of the clients list,
 * the client's page, its commercial terms and the job's Fee line (T-2507). `of` names what a percentage is taken of;
 * null when no amount is agreed.
 */
export function feeTermsText(terms: Terms, of: string): string | null {
  const { feePaise, feeBasisPoints } = terms;
  switch (terms.model) {
    case "FLAT":
      return feePaise === null ? null : `${formatPaise(feePaise)} per placement`;
    case "PER_HEAD":
      return feePaise === null ? null : `${formatPaise(feePaise)} per head, per month`;
    case "RETAINER":
      return feePaise === null ? null : `${formatPaise(feePaise)} a month, whatever the head count`;
    case "MILESTONE":
      return feePaise === null ? null : `${formatPaise(feePaise)} in instalments`;
    case "MARKUP":
    case "COST_PLUS":
      if (feeBasisPoints === null || terms.feeBase === null) return null;
      return `${percent(feeBasisPoints)} ${terms.model === "MARKUP" ? "markup" : "margin"} on ${STAFFING_FEE_BASE_LABEL[terms.feeBase].toLowerCase()}`;
    case "PERCENT_OF_CTC":
      return feeBasisPoints === null ? null : `${percent(feeBasisPoints)} of ${of}`;
    case "SLAB":
      return "Slabs by annual CTC";
  }
}

/** What billing charges the client, in one line. `jobBasis` is the job's own fee basis, which wins over the client's. */
export function billingFeeText(terms: BillingTerms, jobBasis?: RequirementSalaryBasis | null): string | null {
  return feeTermsText(terms, jobBasis ? requirementFeeBasisPhrase(jobBasis, terms.feeCtcBasis) : feeBasisPhrase(terms.feeCtcBasis));
}

/** One slab in words: "Up to ₹5,00,000: 8% of annual CTC". */
export function slabText(slab: FeeSlab): string {
  return `${slab.upToCtcPaise === null ? "Above that" : `Up to ${formatPaise(slab.upToCtcPaise)}`}: ${slab.flatPaise !== null ? formatPaise(slab.flatPaise) : `${percent(slab.basisPoints ?? 0)} of annual CTC`}`;
}

/** One instalment in words: "On joining: 50%, on joining". */
export function milestoneText(milestone: FeeMilestone): string {
  return `${milestone.label}: ${percent(milestone.shareBasisPoints)}, ${milestone.afterDays === 0 ? "on joining" : `${milestone.afterDays} days after joining`}`;
}
