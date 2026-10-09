/** class-transformer `@Transform` helpers for text fields of request DTOs. */

/** Trims text; other values pass through for the validators to reject. */
export const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

/** Trims text; empty text means "not set", so an emptied form field clears the column. */
export const trimOrNull = ({ value }: { value: unknown }) => {
  if (typeof value !== 'string') return value;
  const trimmed = value.trim();
  return trimmed === '' ? null : trimmed;
};
