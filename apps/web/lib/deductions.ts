import { BASIS_POINTS_MAX, type DeductionKind } from "@fa/shared";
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

/** How a deduction is worked out, in words: "12% of gross pay, at most ₹1,800" or "₹200 a month". */
export function describeRate(kind: DeductionKind, value: number, capPaise: number | null): string {
  if (kind === "FLAT_PAISE") return `${formatPaise(value)} a month`;
  const rate = `${basisPointsToPercentText(value)}% of gross pay`;
  return capPaise === null ? rate : `${rate}, at most ${formatPaise(capPaise)}`;
}
