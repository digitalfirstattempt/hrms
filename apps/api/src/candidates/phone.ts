import { normalizePhone } from '@fa/shared';

/**
 * class-transformer helper for phone fields: the stored form when the value is a valid number,
 * otherwise the value unchanged, for `@Matches(PHONE_PATTERN)` to reject. The rule itself is
 * `@fa/shared`'s (T-1130, D-650).
 */
export const toPhone = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? (normalizePhone(value) ?? value.trim()) : value;

/** `toPhone` for an optional phone that may be cleared: `null` and empty (or blank) text become `null` (T-2441). */
export const toPhoneOrNull = ({ value }: { value: unknown }): unknown =>
  value === null || (typeof value === 'string' && value.trim() === '')
    ? null
    : toPhone({ value });
