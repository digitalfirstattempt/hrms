import { REQUIREMENT_SALARY_BASIS_LABEL, type RequirementSalaryBasis } from "@fa/shared";
import { formatPaise } from "./money";

type SalaryRange = { salaryMinPaise: number | null; salaryMaxPaise: number | null; salaryBasis: RequirementSalaryBasis };

/**
 * A job's salary range with its basis (T-2054, T-2079): "₹25,000 to ₹35,000 (Monthly CTC)", "From ₹25,000 (Annual CTC)";
 * `null` when neither end is set. The staff sheet, the vendor portal and the public job page all print it this way.
 */
export function salaryRangeText({ salaryMinPaise: min, salaryMaxPaise: max, salaryBasis }: SalaryRange): string | null {
  const range =
    min !== null && max !== null
      ? min === max
        ? formatPaise(min)
        : `${formatPaise(min)} to ${formatPaise(max)}`
      : min !== null
        ? `From ${formatPaise(min)}`
        : max !== null
          ? `Up to ${formatPaise(max)}`
          : null;
  return range && `${range} (${REQUIREMENT_SALARY_BASIS_LABEL[salaryBasis]})`;
}
