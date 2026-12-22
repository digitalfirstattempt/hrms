import { BUILDER_EXPORT_EXTENSION, type BuilderExportFormat, type ReportColumnFormat } from "@fa/shared";
import { formatBusinessDate } from "@/lib/datetime";
import { formatPaiseFixed } from "@/lib/money";
import { formatPercent, formatRate } from "@/lib/percent";

/** One report cell: text, a number, or `null` when there is nothing to show (a rate over zero rows). */
export type Cell = string | number | null;

/** Numbers sit on the right; names and codes on the left. */
export function isNumeric(format: ReportColumnFormat) {
  return format === "COUNT" || format === "PERCENT" || format === "BASIS_POINTS" || format === "DAYS" || format === "MONEY";
}

/**
 * A cell as the table shows it. The API's numbers are shown as they are (only money, which is integer paise, and
 * business days are put in words here), so the screen and the CSV carry the same values.
 */
export function formatCell(format: ReportColumnFormat, cell: Cell) {
  if (cell === null) return "—";
  if (format === "PERCENT" && typeof cell === "number") return formatPercent(cell);
  if (format === "BASIS_POINTS" && typeof cell === "number") return formatRate(cell);
  if (format === "MONEY" && typeof cell === "number") return formatPaiseFixed(cell);
  if (format === "DATE") return formatBusinessDate(String(cell));
  return String(cell);
}

/** Name of the downloaded file: the report and the window it covers, as the API names it. */
export function exportFileName(title: string, from: string, to: string) {
  return `${title.toLowerCase().replaceAll(" ", "-")}-${from}-to-${to}.csv`;
}

/** Name of a downloaded custom report: the dataset and the window it covers, as the API names it. */
export function builderFileName(title: string, from: string, to: string, format: BuilderExportFormat) {
  return `${title.toLowerCase()}-${from}-to-${to}.${BUILDER_EXPORT_EXTENSION[format]}`;
}
