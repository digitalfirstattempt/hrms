import { randomInt } from 'node:crypto';
import { addDays, fromDbDate } from './../src/common/date-only.js';
import {
  financialYearOf,
  invoiceNumber,
} from './../src/invoices/invoice-number.js';

/**
 * The statutory-number columns (T-512, D-097) for an invoice a spec writes straight to the database,
 * past the counter. The sequence is a random value far above any the counter reaches, so it never
 * meets a number the API hands out while the e2e files run in parallel on one database.
 */
export function invoiceNumbering(invoiceDate: string | Date) {
  const day =
    typeof invoiceDate === 'string' ? invoiceDate : fromDbDate(invoiceDate);
  const financialYear = financialYearOf(day);
  const seq = randomInt(1_000_000, 9_999_999);
  return {
    financialYear,
    seq,
    number: invoiceNumber(financialYear, seq, 'FA'),
  };
}

/**
 * Invoice dates for a spec that raises backdated invoices through the API. An invoice cannot be
 * dated before the latest one of its financial year (D-097), and the e2e files share one database,
 * so a backdated raise in the current year would fail whenever another file's invoice dated today
 * is already there. Each spec takes a past financial year no other file uses (`startYear`, the
 * April it begins in) and gets one new day of it per call, never going back.
 */
export function backdatedDays(startYear: number): () => string {
  let next = 0;
  return () => addDays(`${startYear}-04-01`, next++);
}
