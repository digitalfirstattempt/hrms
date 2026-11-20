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

/** Trims and collapses runs of whitespace to one space; empty means "not set" (a branch name, D-591). */
export const squashOrNull = ({ value }: { value: unknown }) => {
  if (typeof value !== 'string') return value;
  const squashed = value.trim().replace(/\s+/g, ' ');
  return squashed === '' ? null : squashed;
};

/** Trims and collapses whitespace in each string of a list (holiday departments, T-2190); other values pass through. */
export const squashEach = ({ value }: { value: unknown }) =>
  Array.isArray(value)
    ? value.map((v: unknown) =>
        typeof v === 'string' ? v.trim().replace(/\s+/g, ' ') : v,
      )
    : value;
