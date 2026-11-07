/**
 * Human codes shown in JetBrains Mono next to a record's name (root `CLAUDE.md` → IDs). The number is
 * the record's unique `code` column; the first four digits are zero padded. A code used by one module
 * only (`EXP-0001`, `PAY-0001`) stays in that module's `format.ts`. An invoice shows the statutory `number`
 * the API sends (`FA/26-27/0001`, D-097), not a code made here.
 */

function padded(prefix: string, code: number) {
  return `${prefix}-${String(code).padStart(4, "0")}`;
}

/** Candidate code, "CAND-0001". Also the candidate a lead became. */
export function candidateCode(code: number) {
  return padded("CAND", code);
}

/** Client code, "CLI-0001". Also what the clients list searches for. */
export function clientCode(code: number) {
  return padded("CLI", code);
}

/** Requirement code, "REQ-0001". */
export function requirementCode(code: number) {
  return padded("REQ", code);
}

/** "PMT-0001". */
export function paymentCode(code: number) {
  return padded("PMT", code);
}

/** Receipt code, "RCT-0001" (T-859). */
export function receiptCode(code: number) {
  return padded("RCT", code);
}

/** Vendor code, "VEN-0001". */
export function vendorCode(code: number) {
  return padded("VEN", code);
}

/** Vendor payout code, "VPY-0001" (T-702). */
export function vendorPayoutCode(code: number) {
  return padded("VPY", code);
}

/** Incentive code, "INC-0001" (T-783). */
export function incentiveCode(code: number) {
  return padded("INC", code);
}

/** Support desk request code, "SUP-0001" (T-828). */
export function supportRequestCode(code: number) {
  return padded("SUP", code);
}

/** Vendor support ticket code, "VTK-0001" (T-884). */
export function vendorTicketCode(code: number) {
  return padded("VTK", code);
}
