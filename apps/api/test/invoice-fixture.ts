import { randomInt } from 'node:crypto';
import { addDays, fromDbDate } from './../src/common/date-only.js';
import {
  financialYearOf,
  invoiceNumber,
} from './../src/invoices/invoice-number.js';
import { invoiceNoteNumber } from './../src/invoice-notes/note-number.js';
import type { InvoiceNoteKind } from '@fa/shared';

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

/** The same columns for a credit or debit note written straight to the database: the number carries the CN/ or DN/ prefix (D-960). */
export function noteNumbering(
  kind: InvoiceNoteKind,
  noteDate: string | Date,
) {
  const day =
    typeof noteDate === 'string' ? noteDate : fromDbDate(noteDate);
  const financialYear = financialYearOf(day);
  const seq = randomInt(1_000_000, 9_999_999);
  return {
    financialYear,
    seq,
    number: invoiceNoteNumber(kind, financialYear, seq),
  };
}

/**
 * Invoice dates for a spec that raises backdated invoices through the API. An invoice cannot be
 * dated before the latest one of its financial year (D-097), and the e2e files share one database,
 * so a backdated raise in the current year would fail whenever another file's invoice dated today
 * is already there. Each spec takes a past financial year no other file uses (`startYear`, the
 * April it begins in) and gets one new day of it per call, never going back. Years taken (two
 * files on one year share a counter and a latest date, and fail each other now and then, T-967):
 * 2012 receipts, 2013 invoices, 2014 payments. The invoices spec also raises on fixed dates in
 * 2003, 2007, 2008, 2011, 2015, 2016, 2018 and 2019, and accounting-export writes invoice rows in
 * 2005: pick a year outside all of these.
 */
export function backdatedDays(startYear: number): () => string {
  let next = 0;
  return () => addDays(`${startYear}-04-01`, next++);
}
