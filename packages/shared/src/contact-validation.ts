/**
 * One rule per contact and tax field (T-2441, D-22441): Indian mobile phone, email, GSTIN, PAN and PIN. The API's
 * class-validator decorators (`apps/api/src/common/contact-validators.ts`) and the web forms read these checks, so a
 * value the form accepts is a value the API accepts. Phone, GSTIN-checksum and PIN rules already lived here
 * (`phone.ts`, `gst-states.ts`, `vendor-registration.ts`); this file reuses them.
 */
import { gstStateName, GSTIN_PATTERN, isGstinChecksumValid } from "./gst-states.js";
import { normalizePhone } from "./phone.js";
import { PIN_PATTERN } from "./vendor-registration.js";

const EMAIL_LOCAL = "[A-Za-z0-9!#$%&'*+/=?^_`{|}~-]+(?:\\.[A-Za-z0-9!#$%&'*+/=?^_`{|}~-]+)*";
const EMAIL_LABEL = "[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?";

/**
 * An email address, the one rule for the web forms and the API (`@IsEmailAddress`). Plain ASCII: a local part of
 * letters, digits and the RFC 5322 symbols (`+`, `_`, `-` and the like) in dot-separated runs; a domain of letters, digits and inner hyphens
 * (no underscore) in labels of at most 63; a top-level domain of 2 to 63 letters. Every address it takes is one
 * class-validator's `isEmail` takes too, so the form never passes what the API refuses.
 */
export const EMAIL_PATTERN = new RegExp(`^${EMAIL_LOCAL}@(?:${EMAIL_LABEL}\\.)+[A-Za-z]{2,63}$`);
/** Mail limits: 64 characters before the `@`, 254 in all. */
export const EMAIL_LOCAL_MAX = 64;
export const EMAIL_MAX = 254;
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

/** Whether the text (trimmed) is an email address under `EMAIL_PATTERN` and the mail length limits. */
export function isEmail(input: string): boolean {
  const email = input.trim();
  return email.length <= EMAIL_MAX && email.indexOf("@") <= EMAIL_LOCAL_MAX && EMAIL_PATTERN.test(email);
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
