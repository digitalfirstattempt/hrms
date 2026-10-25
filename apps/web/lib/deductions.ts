import { BASIS_POINTS_MAX, EMPLOYEE_TYPE_LABEL, ROLE_LABEL, type DeductionKind, type EmployeeType, type Role } from "@fa/shared";
import { formatPaise } from "@/lib/money";

/** Basis points as the percent text a user would type: 1250 → "12.5", 1200 → "12", 5 → "0.05". No floating point. */
export function basisPointsToPercentText(basisPoints: number): string {
  const whole = Math.trunc(basisPoints / 100);
  const rest = basisPoints % 100;
  if (rest === 0) return String(whole);
  const fraction = String(rest).padStart(2, "0").replace(/0$/, "");
  return `${whole}.${fraction}`;
}

/**
 * Typed percent to basis points: "12.5" → 1250. `null` for anything that is not more than 0 and at
 * most 100 with up to two decimals (the API holds a percentage to 1 to 10,000 basis points).
 */
export function percentTextToBasisPoints(text: string): number | null {
  const match = /^(\d{1,3})(?:\.(\d{1,2}))?$/.exec(text.trim());
  if (!match) return null;
  const [, whole = "0", fraction = ""] = match;
  const basisPoints = Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
  return basisPoints >= 1 && basisPoints <= BASIS_POINTS_MAX ? basisPoints : null;
}

/** The fields that decide a deduction or an earning (a component, or an audit row's before or after); an earning has no yearly ceiling. */
type DeductionTerms = { kind: DeductionKind; value: number; capPaise: number | null; yearlyCapPaise?: number | null };

/** How a deduction is worked out, in words: "12% of gross pay, at most ₹1,800" or "₹200 a month, at most ₹2,500 a year". */
export function describeRate({ kind, value, capPaise, yearlyCapPaise }: DeductionTerms): string {
  let text: string;
  if (kind === "FLAT_PAISE") text = `${formatPaise(value)} a month`;
  else {
    text = `${basisPointsToPercentText(value)}% of gross pay`;
    if (capPaise !== null) text += `, at most ${formatPaise(capPaise)} a month`;
  }
  return yearlyCapPaise == null ? text : `${text}, at most ${formatPaise(yearlyCapPaise)} a year`;
}

/** Who a deduction applies to, in words: "Everyone" or "Manager, Team Lead · Intern" (T-752, D-084). */
export function describeApplies({ appliesToRoles = [], appliesToEmployeeTypes = [] }: { appliesToRoles?: Role[]; appliesToEmployeeTypes?: EmployeeType[] }): string {
  const parts = [appliesToRoles.map((r) => ROLE_LABEL[r]).join(", "), appliesToEmployeeTypes.map((t) => EMPLOYEE_TYPE_LABEL[t]).join(", ")].filter(Boolean);
  return parts.length === 0 ? "Everyone" : parts.join(" · ");
}

type Fields = DeductionTerms & { name: string; active: boolean; sortOrder: number; appliesToRoles?: Role[]; appliesToEmployeeTypes?: EmployeeType[] };

/**
 * What one edit changed, as short phrases for the change log: the rate (with both ceilings) as "from → to", the
 * name, paused or resumed, and the payslip order. Empty when nothing a person would care about moved.
 */
export function describeChanges(from: Fields, to: Fields): string[] {
  const parts: string[] = [];
  if (from.name !== to.name) parts.push(`Name: ${from.name} → ${to.name}`);
  if (describeRate(from) !== describeRate(to)) parts.push(`Rate: ${describeRate(from)} → ${describeRate(to)}`);
  if (describeApplies(from) !== describeApplies(to)) parts.push(`Applies to: ${describeApplies(from)} → ${describeApplies(to)}`);
  if (from.active !== to.active) parts.push(to.active ? "Resumed" : "Paused");
  if (from.sortOrder !== to.sortOrder) parts.push(`Order: ${from.sortOrder} → ${to.sortOrder}`);
  return parts;
}
