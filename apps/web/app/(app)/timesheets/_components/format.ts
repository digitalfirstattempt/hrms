import { TIMESHEET_DAY_MAX_MINUTES, TIMESHEET_DAY_STATUSES, TIMESHEET_DAY_STATUS_LABEL, TIMESHEET_WORKED_STATUSES, type TimesheetDayStatus, type TimesheetStatus } from "@fa/shared";
import type { Tone } from "@/components/patterns/status-badge";
import { shiftDay, todayInIndia } from "@/lib/datetime";

export const STATUS_TONE: Record<TimesheetStatus, Tone> = { DRAFT: "neutral", VERIFIED: "info", CLIENT_APPROVED: "success" };

/** Whether a day with this status takes worked hours. */
export const takesHours = (status: TimesheetDayStatus | "") => (TIMESHEET_WORKED_STATUSES as readonly string[]).includes(status);

/** 510 as "8h 30m", 480 as "8h", 45 as "45m". */
export function minutesLabel(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return [h > 0 ? `${h}h` : "", m > 0 ? `${m}m` : ""].filter(Boolean).join(" ") || "0h";
}

/** Hours typed as a decimal ("8", "7.5") as whole minutes; empty is `null`, anything else (negative, over a day, text) is `undefined`. */
export function hoursToMinutes(text: string): number | null | undefined {
  const trimmed = text.trim();
  if (trimmed === "") return null;
  if (!/^\d+(\.\d+)?$/.test(trimmed)) return undefined;
  const minutes = Math.round(Number(trimmed) * 60);
  return minutes <= TIMESHEET_DAY_MAX_MINUTES ? minutes : undefined;
}

/** Minutes as the decimal hours the input takes: 450 as "7.5". */
export const minutesToHours = (minutes: number | null) => (minutes === null ? "" : String(Math.round((minutes / 60) * 100) / 100));

/** The days of a month a deployment runs, `YYYY-MM-DD`: the month cut to the start and end dates (the API holds the same rule). */
export function expectedDays(month: string, startsOn: string, endsOn: string | null): string[] {
  const first = `${month}-01`;
  const last = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).getUTCDate();
  const end = `${month}-${String(last).padStart(2, "0")}`;
  const from = startsOn > first ? startsOn : first;
  const to = endsOn !== null && endsOn < end ? endsOn : end;
  const days: string[] = [];
  for (let day = from; day <= to; day = shiftDay(day, 1)) days.push(day);
  return days;
}

/** One day in the editor: a status (`""` = not recorded yet) and the hours as typed. */
export type DayRow = { status: TimesheetDayStatus | ""; hours: string };

/**
 * "Fill empty days as Present, 8h": every day still empty on or before `today` (India) becomes Present, 8 hours. Later
 * days stay empty, because the API takes only Holiday or Week off for a day that has not come yet. Filled days are kept.
 */
export function fillEmptyDays(rows: Record<string, DayRow>, days: string[], today = todayInIndia()): Record<string, DayRow> {
  return Object.fromEntries(
    days.map((day) => {
      const row = rows[day] ?? { status: "", hours: "" };
      return [day, row.status === "" && day <= today ? { status: "PRESENT", hours: "8" } : row];
    }),
  );
}

export type CsvDay = { day: string; status: TimesheetDayStatus; minutes: number | null };

/**
 * Reads attendance rows from CSV text: `date,status,hours` (hours optional, a header row allowed). The status is a key
 * (`PRESENT`) or its label (`Half day`), any case. Returns the rows and one sentence per line it could not read.
 */
export function parseAttendanceCsv(text: string): { rows: CsvDay[]; problems: string[] } {
  const rows: CsvDay[] = [];
  const problems: string[] = [];
  const lines = text.split(/\r?\n/);
  lines.forEach((raw, index) => {
    const line = raw.trim();
    if (line === "") return;
    const [day = "", statusText = "", hoursText = ""] = line.split(",").map((cell) => cell.trim().replace(/^"|"$/g, ""));
    if (index === 0 && !/^\d{4}-\d{2}-\d{2}$/.test(day)) return; // header
    const wanted = statusText.toLowerCase().replace(/[\s_-]+/g, " ");
    const status = TIMESHEET_DAY_STATUSES.find((s) => s.toLowerCase().replace(/_/g, " ") === wanted || TIMESHEET_DAY_STATUS_LABEL[s].toLowerCase() === wanted);
    const minutes = hoursToMinutes(hoursText);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) problems.push(`Line ${index + 1}: enter the date as YYYY-MM-DD.`);
    else if (!status) problems.push(`Line ${index + 1}: "${statusText}" is not a day status.`);
    else if (minutes === undefined) problems.push(`Line ${index + 1}: "${hoursText}" is not a valid number of hours.`);
    else if (minutes !== null && !takesHours(status)) problems.push(`Line ${index + 1}: hours only go with Present or Half day.`);
    else rows.push({ day, status, minutes });
  });
  return { rows, problems };
}
