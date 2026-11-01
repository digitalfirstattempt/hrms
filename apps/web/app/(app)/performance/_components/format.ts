import { POINT_KINDS, POINT_LABEL, type PointKind, type PointValues } from "@fa/shared";
import { shiftMonth } from "@/lib/datetime";

/** How far `actual` is toward `target`, 0 to 100. No target (0) is 0, and over target stays 100. */
export function percentOfTarget(actual: number, target: number) {
  if (target <= 0) return 0;
  return Math.min(100, Math.round((actual / target) * 100));
}

/** "12 of 40" when there is a target, plain "12" when there is none (a target of 0 means none). */
export function targetText(actual: number, target: number) {
  return target > 0 ? `${actual} of ${target}` : String(actual);
}

/** "2nd of 5": a rank as words, for the recruiter's own card. */
export function rankText(rank: number, outOf: number) {
  const rem100 = rank % 100;
  const rem10 = rank % 10;
  const suffix = rem100 >= 11 && rem100 <= 13 ? "th" : rem10 === 1 ? "st" : rem10 === 2 ? "nd" : rem10 === 3 ? "rd" : "th";
  return `${rank}${suffix} of ${outOf}`;
}

/**
 * The months a picker offers: the last `count` ending at `thisMonth`, plus `selected` when it is older, so the picker
 * never shows a blank for the value it holds. Newest first, no repeats.
 */
export function monthChoices(thisMonth: string, selected: string, count: number) {
  return [...new Set([...lastMonths(thisMonth, count), selected])].sort().reverse();
}

/** The last `count` months ending at `month`, newest first, as `YYYY-MM`. */
export function lastMonths(month: string, count: number) {
  return Array.from({ length: count }, (_, i) => shiftMonth(month, -i));
}

/** "1 point per submission, 2 per interview, 5 per selection, 10 per joining": what a score is made of. */
export function pointsText(points: PointValues) {
  return POINT_KINDS.map((kind, i) => {
    const value = points[kind];
    const unit = i === 0 ? `${value === 1 ? "point" : "points"} per ` : "per ";
    return `${value} ${unit}${POINT_LABEL[kind].one}`;
  }).join(", ");
}

/** "1 interview", "2 interviews": a count with its noun. */
export function countText(count: number, kind: PointKind) {
  return `${count} ${count === 1 ? POINT_LABEL[kind].one : POINT_LABEL[kind].many}`;
}
