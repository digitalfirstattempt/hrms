import { indiaDay } from '../common/date-only.js';

/** GST Rule 46: a serial number is at most 16 characters (also a CHECK on `invoices.number`). */
export const MAX_INVOICE_NUMBER_LENGTH = 16;

/**
 * The financial year (1 April to 31 March) a business day `YYYY-MM-DD` falls in, as `2026-27`.
 * A date has no time, so no time zone applies; `financialYearAt` converts an instant first.
 */
export function financialYearOf(day: string): string {
  const year = Number(day.slice(0, 4));
  const month = Number(day.slice(5, 7));
  const start = month >= 4 ? year : year - 1;
  return `${start}-${String((start + 1) % 100).padStart(2, '0')}`;
}

/** The financial year of an instant, by its India day: 18:30 UTC on 31 March is already 1 April. */
export function financialYearAt(instant: Date): string {
  return financialYearOf(indiaDay(instant));
}

/**
 * The statutory number, `FA/26-27/0001` (D-097): the Owner's prefix (`invoices.numberPrefix`, at most 4
 * characters, D-202), the short year, then the sequence zero-padded to four digits (it keeps growing
 * past 9999). 13 characters with the shipped prefix, 16 at most.
 */
export function invoiceNumber(
  financialYear: string,
  seq: number,
  prefix: string,
): string {
  return `${prefix}/${financialYear.slice(2)}/${String(seq).padStart(4, '0')}`;
}

/** The number as a file name part: `FA/26-27/0001` → `FA-26-27-0001` (a `/` cannot be in a file name). */
export function invoiceNumberForFile(number: string): string {
  return number.replaceAll('/', '-');
}
