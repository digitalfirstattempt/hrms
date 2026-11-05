import { INVOICE_NOTE_PREFIX, type InvoiceNoteKind } from '@fa/shared';

/** The number of a note, `CN/26-27/0001` or `DN/26-27/0001` (T-858, D-285): the kind's fixed prefix, the short year, the sequence zero-padded to four digits. */
export function invoiceNoteNumber(
  kind: InvoiceNoteKind,
  financialYear: string,
  seq: number,
): string {
  return `${INVOICE_NOTE_PREFIX[kind]}/${financialYear.slice(2)}/${String(seq).padStart(4, '0')}`;
}
