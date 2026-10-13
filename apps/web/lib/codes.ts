/**
 * Human codes of finance records, as the API's autoincrement `code` shown in JetBrains Mono. Two
 * modules show both (an invoice's payments, a payment's invoice), so they live here and not in a
 * module's `_components` (T-039 moves the other modules' code helpers here too).
 */

function padded(prefix: string, code: number) {
  return `${prefix}-${String(code).padStart(4, "0")}`;
}

/** "INV-0001". */
export function invoiceCode(code: number) {
  return padded("INV", code);
}

/** "PMT-0001". */
export function paymentCode(code: number) {
  return padded("PMT", code);
}
