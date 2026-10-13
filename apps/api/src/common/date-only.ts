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

/** `YYYY-MM-DD` moved by `days` calendar days (negative goes back). */
export function addDays(day: string, days: number): string {
  const date = toDbDate(day);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}
