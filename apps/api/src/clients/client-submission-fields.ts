import { CLIENT_SUBMISSION_FIELDS } from '@fa/shared';

/** The list in allow-list order with no repeats, so the same set is always stored the same way. */
export function normalizeSubmissionFields(fields: readonly string[]): string[] {
  return CLIENT_SUBMISSION_FIELDS.filter((f) => fields.includes(f));
}

/**
 * The history row for a change of a client's required submission fields, or null when the set ended the same
 * (T-2316, D-22316). Compared as sets: order never makes an edit.
 */
export function submissionFieldEditOf(
  before: readonly string[],
  after: readonly string[],
) {
  const from = normalizeSubmissionFields(before);
  const to = normalizeSubmissionFields(after);
  if (from.length === to.length && from.every((f, i) => f === to[i])) {
    return null;
  }
  return { fromFields: from, toFields: to };
}
