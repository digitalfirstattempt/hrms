import { CLIENT_COMMERCIAL_FIELDS } from '@fa/shared';

/** One changed field as the `client_commercial_edits` row stores it: text before and after, null = none. */
export interface CommercialEditRow {
  field: string;
  fromValue: string | null;
  toValue: string | null;
}

const text = (value: unknown): string | null =>
  value === null || value === undefined ? null : String(value);

/**
 * The rows for the fields of `before` and `after` that ended different (T-1914, D-1914), in the order of
 * `CLIENT_COMMERCIAL_FIELDS`. `fields` limits the check to the keys the edit could touch; `prefix` names an agreement's.
 */
export function commercialEditRows(
  before: object,
  after: object,
  fields: readonly string[] = CLIENT_COMMERCIAL_FIELDS,
  prefix = '',
): CommercialEditRow[] {
  const rows: CommercialEditRow[] = [];
  const was = before as Record<string, unknown>;
  const now = after as Record<string, unknown>;
  for (const field of fields) {
    const from = text(was[field]);
    const to = text(now[field]);
    if (from !== to) {
      rows.push({ field: `${prefix}${field}`, fromValue: from, toValue: to });
    }
  }
  return rows;
}
