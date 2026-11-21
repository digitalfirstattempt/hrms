import type { AttendanceImportProblem } from "./queries";

/** A CSV cell. Text that a spreadsheet would read as a formula starts with `'`, so an email like `=HYPERLINK(...)` stays text. */
function cell(value: string): string {
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

/** The error report (T-2301): the line, the email and the reason for every row that was not imported. */
export function attendanceErrorReport(rejected: readonly AttendanceImportProblem[]): string {
  const lines = [["Line", "Email", "Why it was not imported"].map(cell).join(",")];
  for (const row of rejected) lines.push([String(row.line), row.email, row.message].map(cell).join(","));
  return `﻿${lines.join("\r\n")}\r\n`;
}
