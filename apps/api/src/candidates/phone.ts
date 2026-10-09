/**
 * Candidate phone numbers (T-302, D-024). A candidate's phone is an Indian mobile number,
 * stored as its 10 digits, so `+91 98765 43210`, `098765-43210` and `9876543210` are the same
 * number and the unique index on `candidates.phone` catches the duplicate.
 */

/** The stored form: 10 digits, starting with 6, 7, 8 or 9. */
export const PHONE_PATTERN = /^[6-9]\d{9}$/;

export const PHONE_MESSAGE =
  'Enter a 10-digit mobile number, with or without +91.';

/**
 * The stored form of a phone number, or `null` when it isn't an Indian mobile number. Spaces,
 * dashes, dots and brackets are dropped, then a leading `+91`, `91` or `0` is.
 */
export function normalizePhone(input: string): string | null {
  const compact = input.replace(/[\s().-]/g, '');
  const match = /^(?:\+91|91|0)?([6-9]\d{9})$/.exec(compact);
  return match ? match[1] : null;
}

/**
 * class-transformer helper for phone fields: the stored form when the value is a valid number,
 * otherwise the value unchanged, for `@Matches(PHONE_PATTERN)` to reject.
 */
export const toPhone = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? (normalizePhone(value) ?? value.trim()) : value;
