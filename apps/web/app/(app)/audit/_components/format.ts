/**
 * The saved name of the Audit Center CSV (T-2212): the days the list read, as the API printed them, so the file
 * says which window it holds. Before the list answers there are no days, and the name says so.
 */
export function auditExportFileName(days: { from: string; to: string } | undefined): string {
  return days ? `audit-events-${days.from}-to-${days.to}.csv` : "audit-events.csv";
}
