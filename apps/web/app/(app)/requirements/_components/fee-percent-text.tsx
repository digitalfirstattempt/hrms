import { requirementFeeBasisPhrase, type RequirementSalaryBasis } from "@fa/shared";
import { percentText } from "./jd-fields";

/**
 * The job's percent fee with its real basis ("8% of monthly take-home", T-2323): the job's own fee basis, else the
 * client's. The same resolution as the fee terms view.
 */
export function FeePercentText({
  feePercentBp,
  feeCtcBasis,
  clientFeeCtcBasis,
}: {
  feePercentBp: number;
  feeCtcBasis: RequirementSalaryBasis | null | undefined;
  clientFeeCtcBasis: Parameters<typeof requirementFeeBasisPhrase>[1];
}) {
  return (
    <span className="tabular">
      {percentText(feePercentBp)} of {requirementFeeBasisPhrase(feeCtcBasis, clientFeeCtcBasis)}
    </span>
  );
}
