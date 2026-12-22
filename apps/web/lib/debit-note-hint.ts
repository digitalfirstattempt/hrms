import { formatPaise } from "./money";

/** The line under an owed amount that has unpaid debit notes in it (D-972, T-2508); undefined when it has none. */
export function debitNoteHint(debitOwedPaise: number | undefined): string | undefined {
  return debitOwedPaise ? `incl. ${formatPaise(debitOwedPaise)} debit note` : undefined;
}
