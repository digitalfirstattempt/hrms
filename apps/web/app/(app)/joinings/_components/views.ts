import { isMonth } from "@fa/shared";
import { currentMonthInIndia, shiftDay, todayInIndia } from "@/lib/datetime";

export const JOINING_VIEWS = ["pending", "month", "today", "tomorrow", "dropped", "replacements"] as const;
export type JoiningView = (typeof JOINING_VIEWS)[number];

/**
 * The `GET /joinings` filter: one month, one day as `from` = `to`, every placement dropped after joining (T-1638), or
 * every joining still Pending, due for the onboarding person's follow-up (T-2157, FLOW-037).
 */
export type JoiningsFilter = { month: string } | { from: string; to: string } | { droppedAfterJoining: true } | { status: "SCHEDULED" };

/** The view in `?view=`; anything else is the month view. */
export function joiningView(value: string | null): JoiningView {
  return JOINING_VIEWS.find((v) => v === value) ?? "month";
}

/**
 * The filter for a view (T-767): Today and Tomorrow are one India day, read when called, so a
 * joining dated tomorrow moves to Today at India midnight; the month view takes `?month=` or this month.
 */
export function joiningsFilter(view: JoiningView, queryMonth: string): JoiningsFilter {
  if (view === "dropped") return { droppedAfterJoining: true };
  if (view === "pending") return { status: "SCHEDULED" };
  // The replacements tab reads its own list; the joinings query is switched off there.
  if (view === "month") return { month: isMonth(queryMonth) ? queryMonth : currentMonthInIndia() };
  const day = shiftDay(todayInIndia(), view === "tomorrow" ? 1 : 0);
  return { from: day, to: day };
}

/** The deadline of an open replacement case in words, from the API's `daysLeft` (negative once past). */
export function replacementDaysLabel(daysLeft: number): string {
  if (daysLeft < 0) return `Overdue by ${-daysLeft} ${-daysLeft === 1 ? "day" : "days"}`;
  if (daysLeft === 0) return "Due today";
  return `${daysLeft} ${daysLeft === 1 ? "day" : "days"} left`;
}
