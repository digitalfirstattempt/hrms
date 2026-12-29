"use client";

import { WEEKDAY_LABEL } from "@fa/shared";

/** Monday first, as the attendance calendar is; the stored numbers are 0 = Sunday to 6 = Saturday. */
const ORDER = [1, 2, 3, 4, 5, 6, 0] as const;

/** The days of a weekly-off set in words, Monday first: "Friday, Saturday", or "No weekly off". */
export function weekdaysLine(days: readonly number[]): string {
  return days.length === 0
    ? "No weekly off"
    : ORDER.filter((day) => days.includes(day))
        .map((day) => WEEKDAY_LABEL[day])
        .join(", ");
}

/** One checkbox per day of the week. The caller puts them in a `fieldset` with a `legend`. */
export function WeekdayChecks({ days, onChange }: { days: number[]; onChange: (next: number[]) => void }) {
  const toggle = (day: number) => onChange(days.includes(day) ? days.filter((d) => d !== day) : [...days, day]);
  return (
    <div className="flex flex-wrap gap-2">
      {ORDER.map((day) => (
        <label key={day} className="flex cursor-pointer items-center gap-2 rounded-md border px-3 py-2 text-sm has-[:checked]:border-primary has-[:checked]:bg-primary-soft has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring">
          <input type="checkbox" className="size-4 accent-primary" checked={days.includes(day)} onChange={() => toggle(day)} />
          {WEEKDAY_LABEL[day]}
        </label>
      ))}
    </div>
  );
}
