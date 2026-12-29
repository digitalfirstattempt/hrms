import type { AttendanceImportProblem, AttendanceImportResult } from "./queries";

/** `1 day` / `3 days`. */
const days = (count: number) => `${count} ${count === 1 ? "day" : "days"}`;

/** The summary line: what was added, which open days got their check-out (only when there are any, T-2190b), and what was left out. */
export function importSummary({ created, completed, dryRun, rejected }: AttendanceImportResult): string {
  if (dryRun) {
    const closed = completed > 0 ? ` ${days(completed)} left open would get a check-out,` : "";
    return `Check only, nothing was saved: ${days(created)} would be added,${closed} ${rejected.length} would not be imported.`;
  }
  const closed = completed > 0 ? ` ${days(completed)} left open given a check-out,` : "";
  return `${days(created)} added,${closed} ${rejected.length} not imported.`;
}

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
