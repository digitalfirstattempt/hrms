import { isDay, monthRange, shiftMonth } from "@/lib/datetime";

/** The choices of the page header's period slot (PT-3, T-2384); the value lives in the URL. */
export const PERIODS = ["this-month", "last-month", "this-quarter", "custom"] as const;
export type Period = (typeof PERIODS)[number];

export const PERIOD_LABEL: Record<Period, string> = {
  "this-month": "This month",
  "last-month": "Last month",
  "this-quarter": "This quarter",
  custom: "Custom range",
};

/** The period in the URL, or `fallback` for a missing or unknown value. */
export function parsePeriod(value: string | null | undefined, fallback: Period = "this-month"): Period {
  return (PERIODS as readonly string[]).includes(value ?? "") ? (value as Period) : fallback;
}

/**
 * The days a period covers, `YYYY-MM-DD` both ends, for a list's `from` / `to`. `today` is India's today
 * (`todayInIndia()`). Quarters are calendar quarters (Jan–Mar ...). A custom range takes `from` / `to` as typed: a
 * missing or invalid end is `null`, and ends given the wrong way round are swapped.
 */
export function periodRange(period: Period, today: string, custom: { from?: string; to?: string } = {}): { from: string | null; to: string | null } {
  const month = today.slice(0, 7);
  if (period === "this-month") return monthRange(month)!;
  if (period === "last-month") return monthRange(shiftMonth(month, -1))!;
  if (period === "this-quarter") {
    const year = month.slice(0, 4);
    const first = Math.floor((Number(month.slice(5, 7)) - 1) / 3) * 3 + 1;
    const start = `${year}-${String(first).padStart(2, "0")}`;
    return { from: monthRange(start)!.from, to: monthRange(shiftMonth(start, 2))!.to };
  }
  const from = custom.from && isDay(custom.from) ? custom.from : null;
  const to = custom.to && isDay(custom.to) ? custom.to : null;
  if (from && to && from > to) return { from: to, to: from };
  return { from, to };
}
