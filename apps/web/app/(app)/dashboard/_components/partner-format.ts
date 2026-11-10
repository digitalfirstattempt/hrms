import type { ReportColumnFormat } from "@fa/shared";

/** One row of the partner card: a name and labelled numbers, already taken from the API. */
export type PartnerRow = {
  id: string;
  name: string;
  values: [label: string, value: string | number | null, format: ReportColumnFormat][];
};

/** The cell of the column called `key`; `null` when the report has no such column. */
export function cellAt(columns: readonly { key: string }[], cells: readonly (string | number | null)[], key: string): string | number | null {
  const index = columns.findIndex((c) => c.key === key);
  return index < 0 ? null : (cells[index] ?? null);
}
