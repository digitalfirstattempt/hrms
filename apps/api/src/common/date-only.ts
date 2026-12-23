/** Business dates without a time (`@db.Date`) travel as `YYYY-MM-DD` strings. */

/** `YYYY-MM-DD` as the `@db.Date` value Prisma expects; `null`/`undefined` pass through. */
export function toDbDate(value: string): Date;
export function toDbDate(
  value: string | null | undefined,
): Date | null | undefined;
export function toDbDate(
  value: string | null | undefined,
): Date | null | undefined {
  if (value === null || value === undefined) return value;
  return new Date(`${value}T00:00:00.000Z`);
}

/**
 * True when `value` is a real calendar day written `YYYY-MM-DD`. `new Date` rolls `2026-02-31` over to
 * 3 March and gives Invalid Date for `2026-13-01`, so a day is real only if it reads back the same.
 */
export function isRealDay(value: string): boolean {
  const date = toDbDate(value);
  return !Number.isNaN(date.getTime()) && fromDbDate(date) === value;
}

/** A `@db.Date` value as `YYYY-MM-DD`; `null` passes through. */
export function fromDbDate(value: Date): string;
export function fromDbDate(value: Date | null): string | null;
export function fromDbDate(value: Date | null): string | null {
  return value?.toISOString().slice(0, 10) ?? null;
}

/** `en-CA` formats a date as `YYYY-MM-DD`. */
const INDIA_DAY = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Kolkata',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

/** The business day in India at `now`, as `YYYY-MM-DD`. */
export function indiaDay(now: Date): string {
  return INDIA_DAY.format(now);
}

const INDIA_TIME = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Kolkata',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

/** An instant in India as `YYYY-MM-DD HH:mm`, for a file a spreadsheet sorts (T-2512). */
export function indiaDayTime(at: Date): string {
  return `${indiaDay(at)} ${INDIA_TIME.format(at)}`;
}

/** `YYYY-MM-DD` moved by `days` calendar days (negative goes back). */
export function addDays(day: string, days: number): string {
  const date = toDbDate(day);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

/** Whole calendar days from `from` to `to` (both `YYYY-MM-DD`); negative when `to` is earlier. */
export function daysBetween(from: string, to: string): number {
  return Math.round(
    (toDbDate(to).getTime() - toDbDate(from).getTime()) / 86_400_000,
  );
}

/** First day of the month that holds `day`. */
export function monthStartOf(day: string): string {
  return `${day.slice(0, 7)}-01`;
}

/** First day of the month after the one that holds `day`. */
export function nextMonthStartOf(day: string): string {
  const date = toDbDate(monthStartOf(day));
  date.setUTCMonth(date.getUTCMonth() + 1);
  return fromDbDate(date);
}

/** Last day of the month that holds `day`. */
export function monthEndOf(day: string): string {
  return addDays(nextMonthStartOf(day), -1);
}

/** The instant a business day begins in India (00:00 IST), for `DateTime` (not `@db.Date`) columns. */
export function indiaDayStart(day: string): Date {
  return new Date(`${day}T00:00:00+05:30`);
}

/** The instants an India day starts and the next one starts, as a `DateTime` filter (`gte`, `lt`). */
export function indiaDayRange(day: string): { gte: Date; lt: Date } {
  return {
    gte: indiaDayStart(day),
    lt: indiaDayStart(addDays(day, 1)),
  };
}

const SENTENCE_DAY = new Intl.DateTimeFormat('en-IN', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  timeZone: 'UTC',
});

/** A business date `YYYY-MM-DD` as "12 Nov 2026", for a notification sentence. */
export function sentenceDay(day: string): string {
  return SENTENCE_DAY.format(toDbDate(day));
}

const MONTH_LABEL = new Intl.DateTimeFormat('en-IN', {
  month: 'long',
  year: 'numeric',
  timeZone: 'UTC',
});

/** A month `YYYY-MM` as "October 2026", for a payslip or a notification sentence. */
export function monthLabel(month: string): string {
  return MONTH_LABEL.format(toDbDate(`${month}-01`));
}
