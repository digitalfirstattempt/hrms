/**
 * Money is integer paise everywhere except on screen (root CLAUDE.md → Shared domain conventions).
 * These are the only places the web app turns paise into rupees and back.
 */

const INR = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", trailingZeroDisplay: "stripIfInteger" });

/** Indian grouping, paise only when there are any: 3500050 → "₹35,000.50", 3500000 → "₹35,000". */
export function formatPaise(paise: number): string {
  return INR.format(paise / 100);
}

/** Paise as the rupee text a user would type: 3500050 → "35000.50", 3500000 → "35000". */
export function paiseToRupeeInput(paise: number): string {
  const rupees = Math.trunc(paise / 100);
  const rest = paise % 100;
  return rest === 0 ? String(rupees) : `${rupees}.${String(rest).padStart(2, "0")}`;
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
