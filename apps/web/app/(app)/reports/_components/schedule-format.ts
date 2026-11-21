import { REPORT_LABEL, REPORT_STATUS_FILTER, SCHEDULE_WEEKDAY_LABEL, type ReportKind } from "@fa/shared";

/** The report a schedule sends, with its status or category filter when it has one: "Client performance, Active". */
export function scheduleReportName(schedule: { kind: ReportKind | null; statusFilter: string | null; builderReport?: { name: string } | null }): string {
  // A saved custom report (T-2300) shows its own name; it has no status filter.
  if (schedule.kind === null) return schedule.builderReport ? `${schedule.builderReport.name} (saved report)` : "Saved report";
  const filter = REPORT_STATUS_FILTER[schedule.kind];
  const label = schedule.statusFilter && filter ? filter.label[schedule.statusFilter] : null;
  return label ? `${REPORT_LABEL[schedule.kind]}, ${label}` : REPORT_LABEL[schedule.kind];
}

/** When a schedule sends: "Every Monday at 09:00" or "Day 5 of every month at 09:00" (India time). */
export function scheduleWhen(schedule: { frequency: "WEEKLY" | "MONTHLY"; weekday: number | null; dayOfMonth: number | null; time: string }): string {
  if (schedule.frequency === "WEEKLY") {
    return `Every ${SCHEDULE_WEEKDAY_LABEL[schedule.weekday ?? 1] ?? "week"} at ${schedule.time}`;
  }
  return `Day ${schedule.dayOfMonth ?? 1} of every month at ${schedule.time}`;
}

/** The people a schedule mails: the first two names and how many more. */
export function recipientsText(recipients: { name: string }[]): string {
  const [first, second, ...rest] = recipients;
  if (!first) return "No one";
  if (!second) return first.name;
  return rest.length === 0 ? `${first.name}, ${second.name}` : `${first.name}, ${second.name} and ${rest.length} more`;
}
