import { normalizePhone } from '@fa/shared';

/**
 * class-transformer helper for phone fields: the stored form when the value is a valid number,
 * otherwise the value unchanged, for `@Matches(PHONE_PATTERN)` to reject. The rule itself is
 * `@fa/shared`'s (T-1130, D-650).
 */
export const toPhone = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? (normalizePhone(value) ?? value.trim()) : value;

/**
 * The digits to look a typed phone number up by (stored form of `+91 98765-43210`, or the typed part of one), or null
 * when the search text is not a phone number or has fewer than 3 digits.
 */
export function phoneSearchDigits(q: string): string | null {
  const digits = normalizePhone(q) ?? q.replace(/\D/g, '');
  return digits.length >= 3 && /^[\d\s()+.-]+$/.test(q) ? digits : null;
}

/** `toPhone` for an optional phone that may be cleared: `null` and empty (or blank) text become `null` (T-2441). */
export const toPhoneOrNull = ({ value }: { value: unknown }): unknown =>
  value === null || (typeof value === 'string' && value.trim() === '')
    ? null
    : toPhone({ value });
