import type { CandidateImportRejected } from "./queries";

/** A CSV cell. Text that a spreadsheet would read as a formula starts with `'`, so a name like `=HYPERLINK(...)` stays text. */
function cell(value: string): string {
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

/** The error report (T-840): the file's own columns for every row that was not imported, with its row and the reason first, ready to fix and upload again. */
export function importErrorReport(headers: readonly string[], rejected: readonly CandidateImportRejected[]): string {
  const lines = [["Row", "Why it was not imported", ...headers].map(cell).join(",")];
  for (const row of rejected) {
    lines.push([String(row.row), row.reason, ...row.cells].map(cell).join(","));
  }
  return `﻿${lines.join("\r\n")}\r\n`;
}
