import { normalizePhone } from '@fa/shared';

/**
 * class-transformer helper for phone fields: the stored form when the value is a valid number,
 * otherwise the value unchanged, for `@Matches(PHONE_PATTERN)` to reject. The rule itself is
 * `@fa/shared`'s (T-1130, D-650).
 */
export const toPhone = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? (normalizePhone(value) ?? value.trim()) : value;
