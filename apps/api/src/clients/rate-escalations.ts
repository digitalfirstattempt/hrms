import type { RateEscalationDueState } from '@fa/shared';
import { addDays, daysBetween, toDbDate } from '../common/date-only.js';

/** `day` moved on by `months`, keeping the day of the month or the month's last day when it is shorter (31 Jan + 1 month = 28 Feb). */
export function addMonths(day: string, months: number): string {
  const [year, month, date] = day.split('-').map(Number) as [
    number,
    number,
    number,
  ];
  const index = year * 12 + (month - 1) + months;
  const y = Math.floor(index / 12);
  const m = (index % 12) + 1;
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const d = Math.min(date, last);
  return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

/** The first day a revision may be proposed for an escalation on `nextOn`. */
export function proposeFromOf(nextOn: string, leadDays: number): string {
  return addDays(nextOn, -leadDays);
}

/**
 * The next escalation day of a schedule repeating every `repeatMonths`, counted from `anchor` (its
 * first day) and falling after `after` (the day just handled, never before the current day), so a
 * long-missed schedule does not hand out past days. Stepping from the anchor, not from the stored
 * day, restores the day of the month where the month allows (31 Jan, 28 Feb, 31 Mar). `null` for a
 * schedule that happens once.
 */
export function nextEscalationDay(
  anchor: string,
  repeatMonths: number | null,
  after: string,
): string | null {
  if (repeatMonths === null) return null;
  let next = addMonths(anchor, repeatMonths);
  for (let n = 2; next <= after; n += 1)
    next = addMonths(anchor, repeatMonths * n);
  return next;
}

/** Where an active schedule stands on `today`. */
export function escalationDueState(
  schedule: { nextOn: Date; proposeFrom: Date },
  today: string,
): RateEscalationDueState {
  if (daysBetween(today, schedule.nextOn.toISOString().slice(0, 10)) < 0)
    return 'OVERDUE';
  return schedule.proposeFrom <= toDbDate(today) ? 'DUE' : 'SCHEDULED';
}
