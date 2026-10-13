import type { ReportCell, ReportColumn } from './dto/report.response.js';

/** Lets Excel read UTF-8 names correctly. */
const BOM = '﻿';

/**
 * One CSV field (RFC 4180). A text value that starts with `=`, `+`, `-`, `@`, a tab or a carriage
 * return is prefixed with `'`, so a spreadsheet never runs a name someone typed as a formula.
 * Numbers are written as they are; `null` is an empty field.
 */
export function csvField(cell: ReportCell): string {
  if (cell === null) return '';
  const text =
    typeof cell === 'number'
      ? String(cell)
      : /^[=+\-@\t\r]/.test(cell)
        ? `'${cell}`
        : cell;
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

/**
 * The CSV of a report: the column labels, every row, then the totals row, CRLF line ends, UTF-8
 * with a byte-order mark. It is built from the same cells the screen shows, so the two cannot
 * differ (T-602 acceptance).
 */
export function reportCsv(
  columns: ReportColumn[],
  rows: ReportCell[][],
  totals: ReportCell[],
): string {
  const lines = [
    columns.map((c) => csvField(c.label)),
    ...rows.map((cells) => cells.map(csvField)),
    totals.map(csvField),
  ];
  return BOM + lines.map((line) => line.join(',')).join('\r\n') + '\r\n';
}
