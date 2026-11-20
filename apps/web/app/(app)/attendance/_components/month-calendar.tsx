"use client";

import { BREAK_CATEGORIES, BREAK_CATEGORY_LABEL, isMonth } from "@fa/shared";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { useState } from "react";
import { LoadError } from "@/components/patterns/load-error";
import { ATTENDANCE_TONE, StatusBadge, type Tone } from "@/components/patterns/status-badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { currentMonthInIndia, formatBusinessDay, formatMonth, formatTime, shiftMonth, todayInIndia } from "@/lib/datetime";
import { useListParams } from "@/lib/list-params";
import { cn } from "@/lib/utils";
import { compOffLabel, dayStatusLabel, formatLeaveDays, formatMinutes, halfDayLabel, lateLabel, mondayOffset, SIGN_OUT_CLOSE_NOTE } from "./format";
import { useAttendanceMonth, type AttendanceMonthDay } from "./queries";

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"] as const;

/** Cell background per status tone; a day with nothing stays plain. */
const CELL_TONE: Record<Tone, string> = {
  neutral: "bg-card",
  primary: "bg-primary-soft",
  success: "bg-success-soft",
  warning: "bg-warning-soft",
  danger: "bg-danger-soft",
  info: "bg-info-soft",
};

const DOT_TONE: Record<Tone, string> = {
  neutral: "bg-border",
  primary: "bg-primary",
  success: "bg-success",
  warning: "bg-warning",
  danger: "bg-danger",
  info: "bg-info",
};

/** What a screen reader hears for a day: date, status, late mark, worked time, leave badge. */
function dayDescription(day: AttendanceMonthDay) {
  const parts = [formatBusinessDay(day.day), dayStatusLabel(day)];
  if (day.late) parts.push(lateLabel(day.lateMinutes) ?? "Late");
  if (day.workedMinutes !== null) parts.push(`worked ${formatMinutes(day.workedMinutes)}`);
  if (day.onLeave && day.status !== "ON_LEAVE") parts.push(day.leaveHalf ? "half-day leave" : "on leave");
  const halfDay = halfDayLabel(day);
  if (halfDay) parts.push(halfDay.toLowerCase());
  const compOff = compOffLabel(day.compOffDays);
  if (compOff) parts.push(compOff.toLowerCase());
  if (day.holiday) parts.push(`holiday, ${day.holiday}`);
  else if (day.weeklyOff) parts.push("weekly off");
  return parts.join(", ");
}

/**
 * The caller's month (T-421, D-035): a Monday-first grid, one cell per calendar day, over a summary strip whose
 * totals the API computes from the same days. The month is `?month=YYYY-MM` (this month when absent). A day with
 * no check-in reads "No check-in", never "absent". Company holidays and weekly offs (T-419, D-078) are only marked on the day.
 */
export function MonthCalendar({ userId }: { userId: string }) {
  const { get, setParams } = useListParams();
  const thisMonth = currentMonthInIndia();
  const raw = get("month");
  const month = isMonth(raw) ? raw : thisMonth;
  const { data, isPending, error } = useAttendanceMonth({ month, userId });
  const [picked, setPicked] = useState<string | null>(null);

  const go = (target: string) => {
    setPicked(null);
    setParams({ month: target === thisMonth ? null : target });
  };

  const today = todayInIndia();
  const days = data?.days ?? [];
  const selected = days.find((d) => d.day === picked) ?? days.find((d) => d.day === today) ?? null;

  return (
    <section aria-label="Month view" className="grid grid-cols-[minmax(0,1fr)] gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 aria-live="polite" className="text-base font-semibold">
          {formatMonth(month)}
        </h3>
        <div className="flex items-center gap-1">
          <Button variant="outline" size="icon" aria-label="Previous month" onClick={() => go(shiftMonth(month, -1))}>
            <ChevronLeft />
          </Button>
          <Button variant="outline" onClick={() => go(thisMonth)} disabled={month === thisMonth}>
            This month
          </Button>
          <Button variant="outline" size="icon" aria-label="Next month" onClick={() => go(shiftMonth(month, 1))}>
            <ChevronRight />
          </Button>
        </div>
      </div>

      {error ? (
        <LoadError error={error} compact />
      ) : isPending ? (
        <Skeleton className="h-96 rounded-xl" />
      ) : (
        <>
          <dl className="grid grid-cols-2 gap-3 rounded-xl border bg-card p-4 sm:grid-cols-4">
            <Stat label="Days present" value={String(data.summary.daysPresent)} />
            <Stat label="Days late" value={String(data.summary.daysLate)} warn={data.summary.daysLate > 0} />
            <Stat label="Days on leave" value={String(data.summary.daysOnLeave)} />
            {data.summary.halfDays > 0 && (
              <Stat
                label="Half days"
                value={String(data.summary.halfDays)}
                hint={`${data.summary.shortfallHalfDays} short hours approved, ${data.summary.shortDayHalfDays} under the threshold`}
                warn
              />
            )}
            {data.summary.compOffDays > 0 && <Stat label="Comp-off earned" value={formatLeaveDays(data.summary.compOffDays)} />}
            <Stat label="Hours worked" value={formatMinutes(data.summary.workedMinutes)} hint={data.summary.openDays > 0 ? `${data.summary.openDays} without a check-out` : undefined} />
            <Stat label="Logged in" value={formatMinutes(data.summary.loggedInMinutes)} />
            {BREAK_CATEGORIES.map((c) => (
              <Stat key={c} label={BREAK_CATEGORY_LABEL[c]} value={formatMinutes(data.summary.breakMinutes[c])} />
            ))}
          </dl>

          <div className="rounded-xl border bg-card p-2 sm:p-3">
            <div className="grid grid-cols-7 gap-1 pb-1 text-center text-overline text-muted-foreground uppercase">
              {WEEKDAYS.map((w) => (
                <span key={w}>{w}</span>
              ))}
            </div>
            <ul className="grid grid-cols-7 gap-1">
              {Array.from({ length: mondayOffset(month) }, (_, i) => (
                <li key={`blank-${i}`} aria-hidden="true" />
              ))}
              {days.map((day) => {
                const tone = ATTENDANCE_TONE[day.status];
                const active = selected?.day === day.day;
                return (
                  <li key={day.day}>
                    <button
                      type="button"
                      aria-label={dayDescription(day)}
                      aria-pressed={active}
                      aria-current={day.day === today ? "date" : undefined}
                      onClick={() => setPicked(day.day)}
                      className={cn(
                        "flex min-h-12 w-full flex-col items-center gap-0.5 rounded-md border p-1 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring sm:min-h-20 sm:items-stretch sm:p-1.5",
                        "border-transparent",
                        CELL_TONE[tone],
                        day.future && "opacity-50",
                        active && "ring-2 ring-primary",
                      )}
                    >
                      <span className={cn("tabular text-xs font-medium", day.day === today && "text-primary")}>{Number(day.day.slice(8))}</span>
                      <span className="flex items-center gap-1 sm:hidden">
                        <span className={cn("size-1.5 rounded-full", DOT_TONE[tone])} />
                        {day.late && <span className="size-1.5 rounded-full bg-warning" />}
                        {day.halfDay && <span className="size-1.5 rounded-full bg-danger" />}
                      </span>
                      <span className="hidden min-w-0 flex-col gap-0.5 text-xs sm:flex">
                        {day.status !== "NOT_CHECKED_IN" && <span className="truncate">{dayStatusLabel(day)}</span>}
                        {day.workedMinutes !== null && <span className="tabular text-muted-foreground">{formatMinutes(day.workedMinutes)}</span>}
                        {day.late && <span className="truncate text-warning">Late</span>}
                        {day.halfDay && <span className="truncate text-warning">Half day</span>}
                        {day.compOffDays > 0 && <span className="truncate text-success">Comp-off</span>}
                        {day.onLeave && day.status !== "ON_LEAVE" && <span className="truncate text-warning">{day.leaveHalf ? "Half leave" : "Leave"}</span>}
                        {day.holiday ? <span className="truncate text-muted-foreground">{day.holiday}</span> : day.weeklyOff && <span className="truncate text-muted-foreground">Off</span>}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>

          <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground" aria-label="Legend">
            <Legend tone="success" label="Checked in" />
            <Legend tone="info" label="Present" />
            <Legend tone="warning" label="On leave" />
            <li className="flex items-center gap-1.5">
              <span className="size-2 rounded-full bg-warning" /> Late arrival
            </li>
            <li className="flex items-center gap-1.5">
              <span className="size-2 rounded-full bg-danger" /> Half day (short hours approved or under the threshold)
            </li>
          </ul>

          {selected && <DayDetail day={selected} />}
        </>
      )}
    </section>
  );
}

function Stat({ label, value, hint, warn }: { label: string; value: string; hint?: string; warn?: boolean }) {
  return (
    <div>
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className={cn("tabular text-lg font-semibold", warn && "text-warning")}>{value}</dd>
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
}

function Legend({ tone, label }: { tone: Tone; label: string }) {
  return (
    <li className="flex items-center gap-1.5">
      <span className={cn("size-2 rounded-full", DOT_TONE[tone])} /> {label}
    </li>
  );
}

/** The picked day in full: it is where the 375px grid, which only has room for a dot, shows its details. */
function DayDetail({ day }: { day: AttendanceMonthDay }) {
  return (
    <div className="rounded-xl border bg-card p-4" aria-live="polite">
      <div className="flex flex-wrap items-center gap-2">
        <h4 className="text-sm font-semibold">{formatBusinessDay(day.day)}</h4>
        <StatusBadge tone={ATTENDANCE_TONE[day.status]}>{dayStatusLabel(day)}</StatusBadge>
        {day.onLeave && day.status !== "ON_LEAVE" && <StatusBadge tone="warning">{day.leaveHalf ? "Half-day leave" : "On leave"}</StatusBadge>}
        {day.late && <StatusBadge tone="warning">{lateLabel(day.lateMinutes)}</StatusBadge>}
        {day.halfDay && <StatusBadge tone="warning">{halfDayLabel(day)}</StatusBadge>}
        {day.compOffDays > 0 && <StatusBadge tone="success">{compOffLabel(day.compOffDays)}</StatusBadge>}
        {day.holiday ? <StatusBadge tone="neutral">Holiday: {day.holiday}</StatusBadge> : day.weeklyOff && <StatusBadge tone="neutral">Weekly off</StatusBadge>}
      </div>
      {day.checkInAt ? (
        <dl className="mt-3 grid grid-cols-3 gap-3 text-sm">
          <div>
            <dt className="text-xs text-muted-foreground">Checked in</dt>
            <dd className="tabular font-medium">{formatTime(day.checkInAt)}</dd>
          </div>
          <div>
            <dt className="text-xs text-muted-foreground">Checked out</dt>
            <dd className="tabular font-medium">
              {day.checkOutAt ? formatTime(day.checkOutAt) : "—"}
              {day.checkOutBySignOut && <span className="block text-xs font-normal text-muted-foreground">{SIGN_OUT_CLOSE_NOTE}</span>}
            </dd>
          </div>
          <div>
            <dt className="text-xs text-muted-foreground">Worked</dt>
            <dd className="tabular font-medium">{day.workedMinutes === null ? "—" : formatMinutes(day.workedMinutes)}</dd>
          </div>
          <div>
            <dt className="text-xs text-muted-foreground">Logged in</dt>
            <dd className="tabular font-medium">{day.loggedInMinutes === null ? "—" : formatMinutes(day.loggedInMinutes)}</dd>
          </div>
          {BREAK_CATEGORIES.map((c) => (
            <div key={c}>
              <dt className="text-xs text-muted-foreground">{BREAK_CATEGORY_LABEL[c]}</dt>
              <dd className="tabular font-medium">{formatMinutes(day.breakMinutes[c])}</dd>
            </div>
          ))}
        </dl>
      ) : (
        <p className="mt-2 text-sm text-muted-foreground">{day.future ? "Nothing to show yet." : day.status === "ON_LEAVE" ? "Approved leave." : "No check-in this day."}</p>
      )}
    </div>
  );
}
