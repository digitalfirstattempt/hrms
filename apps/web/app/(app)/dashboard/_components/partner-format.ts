import { REPORT_OTHERS_ID, type ReportColumnFormat } from "@fa/shared";

/** One row of the partner card: a name and labelled numbers, already taken from the API. */
export type PartnerRow = {
  id: string;
  name: string;
  values: [label: string, value: string | number | null, format: ReportColumnFormat][];
};

/** A report page without its Others row, which is no person, client or vendor. */
export function namedRows<T extends { id: string }>(items: readonly T[]): T[] {
  return items.filter((row) => row.id !== REPORT_OTHERS_ID);
}

/** "Showing 5 of 12 clients, most joinings first.": what a cut card shows of its whole list. */
export function shownText(shown: number, total: number, noun: string) {
  const what = `${total} ${noun}${total === 1 ? "" : "s"}`;
  return `Showing ${shown < total ? `${shown} of ${what}` : total === 1 ? what : `all ${what}`}, most joinings first.`;
}

/** The cell of the column called `key`; `null` when the report has no such column. */
export function cellAt(columns: readonly { key: string }[], cells: readonly (string | number | null)[], key: string): string | number | null {
  const index = columns.findIndex((c) => c.key === key);
  return index < 0 ? null : (cells[index] ?? null);
}
