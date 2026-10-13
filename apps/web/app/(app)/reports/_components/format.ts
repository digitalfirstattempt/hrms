import type { ReportColumnFormat } from "@fa/shared";

/** One report cell: text, a number, or `null` when there is nothing to show (a rate over zero rows). */
export type Cell = string | number | null;

/** Numbers sit on the right; names and codes on the left. */
export function isNumeric(format: ReportColumnFormat) {
  return format === "COUNT" || format === "PERCENT" || format === "DAYS";
}

/** A cell as the table shows it. The API's numbers are shown as they are, so the screen and the CSV carry the same values. */
export function formatCell(format: ReportColumnFormat, cell: Cell) {
  if (cell === null) return "—";
  if (format === "PERCENT" && typeof cell === "number") return `${cell.toFixed(1)}%`;
  return String(cell);
}

/** Name of the downloaded file: the report and the window it covers, as the API names it. */
export function exportFileName(title: string, from: string, to: string) {
  return `${title.toLowerCase().replaceAll(" ", "-")}-${from}-to-${to}.csv`;
}
