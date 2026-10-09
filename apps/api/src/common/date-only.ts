/** Business dates without a time (`@db.Date`) travel as `YYYY-MM-DD` strings. */

/** `YYYY-MM-DD` as the `@db.Date` value Prisma expects; `null`/`undefined` pass through. */
export function toDbDate(
  value: string | null | undefined,
): Date | null | undefined {
  if (value === null || value === undefined) return value;
  return new Date(`${value}T00:00:00.000Z`);
}

/** A `@db.Date` value as `YYYY-MM-DD`. */
export function fromDbDate(value: Date | null): string | null {
  return value?.toISOString().slice(0, 10) ?? null;
}
