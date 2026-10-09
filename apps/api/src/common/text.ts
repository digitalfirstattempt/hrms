/** class-transformer helpers for text fields in request DTOs (`@Transform(trim)`). */

/** Trims a string; other values pass through for the validators to reject. */
export const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

/** Empty text means "not set", so an emptied form field clears the column. */
export const trimOrNull = ({ value }: { value: unknown }) => {
  if (typeof value !== 'string') return value;
  const trimmed = value.trim();
  return trimmed === '' ? null : trimmed;
};
