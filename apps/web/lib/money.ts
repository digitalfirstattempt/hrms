/**
 * Money is integer paise everywhere except on screen (root CLAUDE.md → Shared domain conventions).
 * These are the only places the web app turns paise into rupees and back.
 */

const INR = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", trailingZeroDisplay: "stripIfInteger" });
const INR_FIXED = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR" });

/** Indian grouping, paise only when there are any: 3500050 → "₹35,000.50", 3500000 → "₹35,000". */
export function formatPaise(paise: number): string {
  return INR.format(paise / 100);
}

/**
 * Same as `formatPaise` but always two decimals, for ledgers where amounts line up in a column:
 * 45000 → "₹450.00", 45050 → "₹450.50". Expenses use it; do not mix both styles on one screen.
 */
export function formatPaiseFixed(paise: number): string {
  return INR_FIXED.format(paise / 100);
}

/**
 * Paise as the rupee text a user would type: 3500050 → "35000.50", 3500000 → "35000".
 * Negative paise keep one leading sign: -150 → "-1.50", -50 → "-0.50". `rupeeInputToPaise`
 * still rejects that text, since amount fields take zero or more.
 */
export function paiseToRupeeInput(paise: number): string {
  const sign = paise < 0 ? "-" : "";
  const abs = Math.abs(paise);
  const rupees = Math.trunc(abs / 100);
  const rest = abs % 100;
  return sign + (rest === 0 ? String(rupees) : `${rupees}.${String(rest).padStart(2, "0")}`);
}

/**
 * Typed rupees to integer paise, without floating point: "35,000.5" → 3500050. Empty text is
 * `null` (no amount). Anything that is not a zero-or-more amount with at most two decimals is `undefined`.
 */
export function rupeeInputToPaise(text: string): number | null | undefined {
  const clean = text.replace(/[,\s₹]/g, "");
  if (clean === "") return null;
  const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(clean);
  if (!match) return undefined;
  const [, rupees = "0", fraction = ""] = match;
  return Number(rupees) * 100 + Number(fraction.padEnd(2, "0"));
}

/**
 * Stricter variant of `rupeeInputToPaise` for a required amount (expenses): `null` is "not a valid
 * amount", empty text included. Commas are allowed only between digits ("1,200", "1,20,000"), not
 * leading, trailing or doubled, and the rupee sign and inner spaces are rejected. Only leading and
 * trailing spaces are trimmed.
 */
export function strictRupeesToPaise(input: string): number | null {
  const match = /^(\d+(?:,\d+)*)(?:\.(\d{1,2}))?$/.exec(input.trim());
  if (!match) return null;
  const [, rupees = "0", fraction = ""] = match;
  return Number(rupees.replaceAll(",", "")) * 100 + Number(fraction.padEnd(2, "0"));
}

/** Typed percent to basis points without floating point: "8.33" → 833, "100" → 10000. Empty or not a percent with at most two decimals is `null`. */
export function percentInputToBasisPoints(text: string): number | null {
  const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(text.replace(/[%\s]/g, ""));
  if (!match) return null;
  const [, whole = "0", fraction = ""] = match;
  return Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
}

/** Basis points as the percent text a user would type: 833 → "8.33", 1000 → "10". */
export function basisPointsToPercentInput(basisPoints: number): string {
  const whole = Math.trunc(basisPoints / 100);
  const rest = basisPoints % 100;
  return rest === 0 ? String(whole) : `${whole}.${String(rest).padStart(2, "0").replace(/0$/, "")}`;
}
