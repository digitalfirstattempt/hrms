/**
 * One rule per contact and tax field (T-2441, D-22441): Indian mobile phone, email, GSTIN, PAN and PIN. The API's
 * class-validator decorators (`apps/api/src/common/contact-validators.ts`) and the web forms read these checks, so a
 * value the form accepts is a value the API accepts. Phone, GSTIN-checksum and PIN rules already lived here
 * (`phone.ts`, `gst-states.ts`, `vendor-registration.ts`); this file reuses them.
 */
import { gstStateName, GSTIN_PATTERN, isGstinChecksumValid } from "./gst-states.js";
import { normalizePhone } from "./phone.js";
import { PIN_PATTERN } from "./vendor-registration.js";

/**
 * An email address: something, `@`, a domain with at least one dot; no spaces and no empty labels. Deliberately
 * loose (the mail server is the real check); the API also runs class-validator's `IsEmail`.
 */
export const EMAIL_PATTERN = /^[^\s@]+@[^\s@.]+(\.[^\s@.]+)+$/;
export const EMAIL_MESSAGE = "Enter a valid email address.";

/** PAN: five letters, four digits, one letter (upper case; callers upper-case typed text first). */
export const PAN_PATTERN = /^[A-Z]{5}[0-9]{4}[A-Z]$/;
export const PAN_MESSAGE = "Enter the PAN as 5 letters, 4 digits and 1 letter.";

export const GSTIN_MESSAGE = "Enter a valid 15-character GSTIN, such as 27AAPFU0939F1ZV.";
export const GSTIN_STATE_MESSAGE =
  "The first two digits of this GSTIN are not a GST state code. Compare it with the GST certificate.";
export const GSTIN_CHECKSUM_MESSAGE =
  "This GSTIN does not pass the check: one of its characters is mistyped. Compare it with the GST certificate.";

/** Whether the text is an Indian mobile number, with or without `+91`, `91` or `0`, spaces or dashes. */
export function isIndianPhone(input: string): boolean {
  return normalizePhone(input) !== null;
}

/** Whether the text (trimmed) looks like an email address. */
export function isEmail(input: string): boolean {
  return EMAIL_PATTERN.test(input.trim());
}

/** Whether the text (trimmed) is a 6-digit Indian PIN code that does not start with 0. */
export function isPin(input: string): boolean {
  return PIN_PATTERN.test(input.trim());
}

/** Whether the text, trimmed and upper-cased, is a PAN. */
export function isPan(input: string): boolean {
  return PAN_PATTERN.test(input.trim().toUpperCase());
}

/**
 * What is wrong with a GSTIN, as one sentence, or `null` when it is valid. Trimmed and upper-cased first; checked in
 * order: shape, then the state code is on `GST_STATES`, then the check character (D-203).
 */
export function gstinProblem(input: string): string | null {
  const gstin = input.trim().toUpperCase();
  if (!GSTIN_PATTERN.test(gstin)) return GSTIN_MESSAGE;
  if (gstStateName(gstin.slice(0, 2)) === null) return GSTIN_STATE_MESSAGE;
  if (!isGstinChecksumValid(gstin)) return GSTIN_CHECKSUM_MESSAGE;
  return null;
}

/** Whether the text, trimmed and upper-cased, is a valid GSTIN: shape, listed state code and check character. */
export function isGstin(input: string): boolean {
  return gstinProblem(input) === null;
}
