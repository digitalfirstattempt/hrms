/** Human code, "INV-0001". */
export function invoiceCode(code: number) {
  return `INV-${String(code).padStart(4, "0")}`;
}
