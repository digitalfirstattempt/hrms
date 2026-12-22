import { isOwner, type Role } from "./roles.js";

/**
 * Invoice eligibility (T-855, F-122, D-240): the conditions checked for each candidate before an invoice
 * bills them. A HARD failure always blocks. A SOFT one blocks too, until the Owner overrides it with a
 * reason (D-241). The API runs the checks and answers with these codes; the web prints the labels.
 */
export const ELIGIBILITY_CHECKS = {
  WRONG_CLIENT: { label: "Same client", severity: "HARD" },
  NOT_CONFIRMED: { label: "Joining confirmed", severity: "HARD" },
  JOINING_DATE_NOT_REACHED: { label: "Joining date reached", severity: "SOFT" },
  BILLING_PERIOD_OPEN: { label: "Billing period ended", severity: "SOFT" },
  FEE_NOT_AGREED: { label: "Fee terms agreed", severity: "HARD" },
  CLIENT_NOT_ACTIVE: { label: "Client active", severity: "SOFT" },
  ALREADY_INVOICED: { label: "Not billed already", severity: "HARD" },
} as const;

export type EligibilityCode = keyof typeof ELIGIBILITY_CHECKS;
export type EligibilitySeverity = (typeof ELIGIBILITY_CHECKS)[EligibilityCode]["severity"];

/** The codes in the order the checks run, and so the order a candidate's failures are listed in. */
export const ELIGIBILITY_CODES = Object.keys(ELIGIBILITY_CHECKS) as EligibilityCode[];

/** The `code` of the 400 or 409 the API answers with when the checks block an invoice. */
export const INVOICE_NOT_ELIGIBLE = "INVOICE_NOT_ELIGIBLE";

/**
 * The `code` of the 409 when a replacement's original placement is already billed and the raiser has not confirmed billing
 * the replacement too (T-2506, D-22506). Not an eligibility check: those are the Owner's to override, this is confirmed by
 * whoever may raise.
 */
export const REPLACEMENT_ALREADY_BILLED = "REPLACEMENT_ALREADY_BILLED";

/** Longest reason an override may give. */
export const ELIGIBILITY_OVERRIDE_REASON_MAX = 500;

/** Only the Owner may override a soft failure (D-241). */
export function canOverrideEligibility(role: Role): boolean {
  return isOwner(role);
}
