import { EMPLOYEE_TYPE_LABEL, EMPLOYER_COST_ROUNDING_LABEL, type EmployeeType, type EmployerCostRounding, type PayComponentKind, type WageBase, type WageCeilingRule } from "@fa/shared";
import { describeRate } from "@/lib/deductions";
import { formatPaise } from "@/lib/money";

/** The terms of an employer cost version, or an audit row's before or after (T-900, D-357). */
export type EmployerCostTerms = {
  kind: PayComponentKind;
  value: number;
  capPaise: number | null;
  appliesToEmployeeTypes: EmployeeType[];
  wageCeilingPaise: number | null;
  ceilingRule: WageCeilingRule;
  wageBase: WageBase;
  rounding: EmployerCostRounding;
  effectiveFrom: string;
  effectiveTo: string | null;
};

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** The days a version is in force, in words: "From 1 Apr 2026" or "1 Apr 2026 to 30 Sep 2026". */
export function describeDays({ effectiveFrom, effectiveTo }: Pick<EmployerCostTerms, "effectiveFrom" | "effectiveTo">): string {
  const day = (value: string) => {
    const [year = "", month = "1", date = "1"] = value.split("-");
    return `${Number(date)} ${MONTHS[Number(month) - 1]} ${year}`;
  };
  return effectiveTo === null ? `From ${day(effectiveFrom)}` : `${day(effectiveFrom)} to ${day(effectiveTo)}`;
}

/** What an employer cost is worked out from, as short phrases: the rate with its wage, then the wage ceiling. */
export function describeEmployerRate(terms: Pick<EmployerCostTerms, "kind" | "value" | "capPaise" | "wageBase" | "wageCeilingPaise" | "ceilingRule">): string[] {
  const rate = describeRate({ kind: terms.kind, value: terms.value, capPaise: terms.capPaise });
  const parts = [terms.wageBase === "BASIC" ? rate.replace("of gross pay", "of basic wage") : rate];
  if (terms.wageCeilingPaise !== null) {
    parts.push(terms.ceilingRule === "CAP_BASE" ? `on wages up to ${formatPaise(terms.wageCeilingPaise)}` : `nothing owed above ${formatPaise(terms.wageCeilingPaise)} a month`);
  }
  return parts;
}

/** The rules of a version as short phrases: rate, wage ceiling, rounding, who it applies to. */
export function describeEmployerCost(terms: EmployerCostTerms): string[] {
  const parts = describeEmployerRate(terms);
  if (terms.rounding !== "PAISE_HALF_UP") parts.push(EMPLOYER_COST_ROUNDING_LABEL[terms.rounding].toLowerCase());
  parts.push(terms.appliesToEmployeeTypes.length === 0 ? "everyone" : terms.appliesToEmployeeTypes.map((t) => EMPLOYEE_TYPE_LABEL[t]).join(", "));
  return parts;
}
