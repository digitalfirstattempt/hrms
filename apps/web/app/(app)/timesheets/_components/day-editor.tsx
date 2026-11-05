"use client";

import { TIMESHEET_DAY_STATUSES, TIMESHEET_DAY_STATUS_LABEL, type TimesheetDayStatus } from "@fa/shared";
import { Save, Upload } from "lucide-react";
import { useRef, useState } from "react";
import { toast } from "sonner";
import { ErrorNote } from "@/components/patterns/error-note";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { errorMessage } from "@/lib/api/errors";
import { formatBusinessDay } from "@/lib/datetime";
import { expectedDays, hoursToMinutes, minutesToHours, parseAttendanceCsv, takesHours } from "./format";
import { useSaveTimesheetDays, type Timesheet } from "./queries";

const UNSET = "unset";
type Row = { status: TimesheetDayStatus | ""; hours: string };

/**
 * The days of a draft timesheet (T-898, D-309): one row per day the deployment runs that month, with a status and the
 * hours worked. Rows can be typed or read from a CSV (`date,status,hours`); nothing is saved until Save. The API checks
 * every day again (month, deployment dates, hours only on Present and Half day).
 */
export function DayEditor({ sheet }: { sheet: Timesheet }) {
  const days = expectedDays(sheet.month, sheet.deployment.startsOn, sheet.deployment.endsOn);
  const save = useSaveTimesheetDays();
  const file = useRef<HTMLInputElement>(null);
  const saved = new Map(sheet.days.map((d) => [d.day, d]));
  const [rows, setRows] = useState<Record<string, Row>>(() => Object.fromEntries(days.map((day) => [day, { status: saved.get(day)?.status ?? "", hours: minutesToHours(saved.get(day)?.workedMinutes ?? null) }])));
  const [problems, setProblems] = useState<string[]>([]);

  const set = (day: string, change: Partial<Row>) => setRows((prev) => ({ ...prev, [day]: { ...(prev[day] as Row), ...change } }));
  const invalid = days.some((day) => takesHours(rows[day]?.status ?? "") && hoursToMinutes(rows[day]?.hours ?? "") === undefined);
  const changed = days.filter((day) => {
    const row = rows[day] as Row;
    const before = saved.get(day);
    return row.status !== "" && (row.status !== before?.status || hoursToMinutes(row.hours) !== (before?.workedMinutes ?? null));
  });

  const fillEmpty = () =>
    setRows((prev) => Object.fromEntries(days.map((day) => [day, (prev[day] as Row).status === "" ? { status: "PRESENT" as const, hours: "8" } : (prev[day] as Row)])));

  const onFile = async (chosen: File | undefined) => {
    if (!chosen) return;
    const { rows: parsed, problems: found } = parseAttendanceCsv(await chosen.text());
    const next = { ...rows };
    const outside = parsed.filter((r) => !days.includes(r.day)).map((r) => `${r.day} is outside this month or the deployment's dates.`);
    for (const r of parsed) if (days.includes(r.day)) next[r.day] = { status: r.status, hours: minutesToHours(r.minutes) };
    setRows(next);
    setProblems([...found, ...outside]);
    if (file.current) file.current.value = "";
    toast.success(`${parsed.length - outside.length} days read. Review them, then save.`);
  };

  const onSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    const body = changed.map((day) => {
      const row = rows[day] as Row;
      return { day, status: row.status as TimesheetDayStatus, workedMinutes: takesHours(row.status) ? (hoursToMinutes(row.hours) ?? null) : null };
    });
    save.mutate({ id: sheet.id, days: body }, { onSuccess: () => toast.success("Days saved.") });
  };

  return (
    <form onSubmit={onSubmit} className="grid gap-3">
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="outline" size="sm" onClick={fillEmpty}>
          Fill empty days as Present, 8h
        </Button>
        <Button type="button" variant="outline" size="sm" onClick={() => file.current?.click()}>
          <Upload /> Import CSV
        </Button>
        <input ref={file} type="file" accept=".csv,text/csv" className="sr-only" aria-label="Import attendance CSV" tabIndex={-1} onChange={(event) => void onFile(event.target.files?.[0])} />
      </div>
      <p className="text-xs text-muted-foreground">CSV columns: date (YYYY-MM-DD), status (Present, Half day, Absent, Leave, Holiday, Week off), hours.</p>
      {problems.length > 0 && (
        <ErrorNote variant="plain" size="xs">
          {problems.join(" ")}
        </ErrorNote>
      )}
      <ul className="grid gap-1">
        {days.map((day) => {
          const row = rows[day] as Row;
          return (
            <li key={day} className="grid grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)_4.5rem] items-center gap-2 text-sm">
              <span className="truncate text-xs sm:text-sm">{formatBusinessDay(day).replace(/, \d{4}$/, "")}</span>
              <Select value={row.status === "" ? UNSET : row.status} onValueChange={(v) => set(day, { status: v === UNSET ? "" : (v as TimesheetDayStatus) })}>
                <SelectTrigger size="sm" className="w-full" aria-label={`Status on ${day}`}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={UNSET}>Not recorded</SelectItem>
                  {TIMESHEET_DAY_STATUSES.map((s) => (
                    <SelectItem key={s} value={s}>
                      {TIMESHEET_DAY_STATUS_LABEL[s]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Input
                inputMode="decimal"
                aria-label={`Hours worked on ${day}`}
                aria-invalid={takesHours(row.status) && hoursToMinutes(row.hours) === undefined}
                placeholder="hrs"
                disabled={!takesHours(row.status)}
                value={takesHours(row.status) ? row.hours : ""}
                onChange={(event) => set(day, { hours: event.target.value })}
                className="h-8 px-2"
              />
            </li>
          );
        })}
      </ul>
      {save.error && (
        <ErrorNote variant="plain" size="xs">
          {errorMessage(save.error)}
        </ErrorNote>
      )}
      <Button type="submit" size="sm" className="w-fit" disabled={changed.length === 0 || invalid || save.isPending}>
        <Save /> {save.isPending ? "Saving…" : changed.length > 0 ? `Save ${changed.length} ${changed.length === 1 ? "day" : "days"}` : "Save days"}
      </Button>
    </form>
  );
}
