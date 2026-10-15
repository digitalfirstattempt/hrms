/** A calendar month as `YYYY-MM` with a real month number (01 to 12): the shape of every `month` query and `?month=` in both apps. */
export const MONTH_PATTERN = /^\d{4}-(0[1-9]|1[0-2])$/;

/** True for a `YYYY-MM` month. */
export function isMonth(value: string): boolean {
  return MONTH_PATTERN.test(value);
}
