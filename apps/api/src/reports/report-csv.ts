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
 * Integer paise as rupees with two decimals, by integer maths (`3500050` is `35000.50`), never
 * through a float. The report's money cells are paise; a spreadsheet wants rupees (T-604, D-063).
 */
export function rupeesText(paise: number): string {
  const abs = Math.abs(paise);
  const sign = paise < 0 ? '-' : '';
  return `${sign}${Math.trunc(abs / 100)}.${String(abs % 100).padStart(2, '0')}`;
}

/** Basis points as a percent with two decimals, by integer maths (`1250` is `12.50`, `-5` is `-0.05`). */
export function percentText(basisPoints: number): string {
  const abs = Math.abs(basisPoints);
  const sign = basisPoints < 0 ? '-' : '';
  return `${sign}${Math.trunc(abs / 100)}.${String(abs % 100).padStart(2, '0')}`;
}

/** One cell as written under its column: money columns become rupees, the rest go through `csvField`. */
export function csvCell(column: ReportColumn, cell: ReportCell): string {
  if (column.format === 'MONEY' && typeof cell === 'number') {
    return rupeesText(cell);
  }
  if (column.format === 'BASIS_POINTS' && typeof cell === 'number') {
    return percentText(cell);
  }
  return csvField(cell);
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
  const line = (cells: ReportCell[]) =>
    cells.map((cell, i) => csvCell(columns[i], cell));
  const lines = [
    columns.map((c) => csvField(c.label)),
    ...rows.map(line),
    line(totals),
  ];
  return BOM + lines.map((line) => line.join(',')).join('\r\n') + '\r\n';
}

/** Plain cells as a whole CSV file (T-2512): each through `csvField`, CRLF line ends, UTF-8 with a byte-order mark. */
export function csvLines(rows: ReportCell[][]): string {
  return BOM + rows.map((r) => r.map(csvField).join(',')).join('\r\n') + '\r\n';
}
