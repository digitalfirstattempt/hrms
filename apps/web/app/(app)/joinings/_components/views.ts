import { isMonth } from "@fa/shared";
import { currentMonthInIndia, shiftDay, todayInIndia } from "@/lib/datetime";

export const JOINING_VIEWS = ["month", "today", "tomorrow"] as const;
export type JoiningView = (typeof JOINING_VIEWS)[number];

/** The `GET /joinings` date filter: one month, or one day as `from` = `to`. */
export type JoiningsFilter = { month: string } | { from: string; to: string };

/** The view in `?view=`; anything else is the month view. */
export function joiningView(value: string | null): JoiningView {
  return JOINING_VIEWS.find((v) => v === value) ?? "month";
}

/**
 * The filter for a view (T-767): Today and Tomorrow are one India day, read when called, so a
 * joining dated tomorrow moves to Today at India midnight; the month view takes `?month=` or this month.
 */
export function joiningsFilter(view: JoiningView, queryMonth: string): JoiningsFilter {
  if (view === "month") return { month: isMonth(queryMonth) ? queryMonth : currentMonthInIndia() };
  const day = shiftDay(todayInIndia(), view === "tomorrow" ? 1 : 0);
  return { from: day, to: day };
}
