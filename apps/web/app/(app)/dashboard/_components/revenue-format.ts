/** "2026-10" as "Oct", for a bar label. */
export function shortMonth(month: string): string {
  return new Intl.DateTimeFormat("en-IN", { month: "short", timeZone: "UTC" }).format(new Date(`${month}-01T00:00:00Z`));
}

/** A bar's height as a percentage of the chart's scale, which fits the tallest bar and the target line; 0 when there is nothing to scale against. */
export function barPercent(revenuePaise: number, scalePaise: number): number {
  if (scalePaise <= 0) return 0;
  return Math.min(100, (revenuePaise / scalePaise) * 100);
}

/** The chart's top: the larger of the highest month and the target. */
export function chartScale(revenues: readonly number[], targetPaise: number | null): number {
  return Math.max(0, targetPaise ?? 0, ...revenues);
}

/** "12.5% more than last month", "25% less than last month", or the reason there is no comparison. */
export function changeLabel(changePercent: number | null): string {
  if (changePercent === null) return "No revenue last month to compare with";
  if (changePercent === 0) return "Same as last month";
  return `${Math.abs(changePercent)}% ${changePercent > 0 ? "more" : "less"} than last month`;
}

/** A short amount for a bar label where the full one does not fit: ₹1.2 Cr, ₹3.5 L, ₹47K, ₹850 (rupees, rounded to two significant decimals at most). */
export function formatPaiseCompact(paise: number): string {
  const rupees = paise / 100;
  const short = (value: number, unit: string) => `₹${Number(value.toFixed(value >= 100 ? 0 : value >= 10 ? 1 : 2))}${unit}`;
  if (rupees >= 10_000_000) return short(rupees / 10_000_000, " Cr");
  if (rupees >= 100_000) return short(rupees / 100_000, " L");
  if (rupees >= 1_000) return short(rupees / 1_000, "K");
  return `₹${Math.round(rupees)}`;
}
