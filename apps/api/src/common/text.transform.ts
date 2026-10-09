/** `@Transform` helpers for text fields in request DTOs (T-404). */

/** Trims a string; other values pass through for the validators to reject. */
export const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

/** Trims a string; empty text becomes `null` ("not set"). */
export const trimOrNull = ({ value }: { value: unknown }) => {
  if (typeof value !== 'string') return value;
  const trimmed = value.trim();
  return trimmed === '' ? null : trimmed;
};
