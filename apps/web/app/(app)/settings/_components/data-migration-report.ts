import type { MigrationRow } from "./data-migration-queries";

/** A CSV cell. Text that a spreadsheet would read as a formula starts with `'`, so a name like `=HYPERLINK(...)` stays text. */
function cell(value: string): string {
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

/** An empty file to fill in: the header row alone, as CSV. */
export function migrationTemplate(headers: readonly string[]): string {
  return `﻿${headers.map(cell).join(",")}\r\n`;
}

/** The error report of a dry run (T-870): the file's own columns for every failed row, with its row and the reason first, ready to fix and upload again. */
export function migrationErrorReport(headers: readonly string[], failed: readonly MigrationRow[]): string {
  const lines = [["Row", "Why it was not imported", ...headers].map(cell).join(",")];
  for (const row of failed) {
    lines.push([String(row.row), row.reason, ...row.cells].map(cell).join(","));
  }
  return `﻿${lines.join("\r\n")}\r\n`;
}
