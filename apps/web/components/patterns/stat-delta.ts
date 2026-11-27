/** Which way a KPI moved against the period before (PT-4, T-2384). */
export type DeltaDirection = "up" | "down" | "flat";

/** A KPI's change: its direction and the change in percent, `null` when the previous number was 0 (no base to divide by). */
export type StatDelta = { direction: DeltaDirection; percent: number | null };

/**
 * The change from `previous` to `current` for a KPI delta line. `null` when either number is missing (nothing to
 * compare). A previous 0 gives a direction but no percentage. The percent is the size of the change against the
 * previous number's size (so a negative base still reads the right way), rounded to one decimal; a change that rounds to
 * 0% is flat.
 */
export function statDelta(current: number | null | undefined, previous: number | null | undefined): StatDelta | null {
  if (current === null || current === undefined || previous === null || previous === undefined) return null;
  if (!Number.isFinite(current) || !Number.isFinite(previous)) return null;
  const change = current - previous;
  const direction: DeltaDirection = change > 0 ? "up" : change < 0 ? "down" : "flat";
  if (previous === 0) return { direction, percent: null };
  const percent = Math.round((Math.abs(change) / Math.abs(previous)) * 1000) / 10;
  // A change too small to show (rounds to 0%) reads as no change, not "up 0%".
  if (percent === 0) return { direction: "flat", percent: 0 };
  return { direction, percent };
}

/** The delta line's words: "up 25.2% vs last month", "down vs last month" (previous 0), "no change vs last month". */
export function statDeltaText(delta: StatDelta, label = "vs last month"): string {
  const suffix = label ? ` ${label}` : "";
  if (delta.direction === "flat") return `no change${suffix}`;
  return delta.percent === null ? `${delta.direction}${suffix}` : `${delta.direction} ${delta.percent}%${suffix}`;
}
