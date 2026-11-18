"use client";

import { BREAK_CATEGORIES, BREAK_CATEGORY_LABEL, type BreakCategory } from "@fa/shared";
import { ChevronDown, Coffee, LogIn, LogOut, Play } from "lucide-react";
import { toast } from "sonner";
import { LoadError } from "@/components/patterns/load-error";
import { AttendanceStatusBadge, StatusBadge } from "@/components/patterns/status-badge";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Skeleton } from "@/components/ui/skeleton";
import { errorMessage } from "@/lib/api/errors";
import { formatBusinessDay, formatTime } from "@/lib/datetime";
import { formatMinutes, lateLabel, shiftLabel, SIGN_OUT_CLOSE_NOTE } from "./format";
import { useBreak, useCheck, useTodayAttendance } from "./queries";

/** Today's check-in: status, shift, times and the one button that moves the day on. */
export function TodayCard() {
  const { data, isPending, error } = useTodayAttendance();
  const check = useCheck();
  const rest = useBreak();

  if (error) {
    return (
      <LoadError error={error} compact />
    );
  }
  if (isPending) return <Skeleton className="h-36 rounded-xl" />;

  const { record } = data;
  const late = record ? lateLabel(record.lateMinutes) : null;
  const onCheck = (action: "in" | "out") =>
    check.mutate(action, {
      onSuccess: (today) =>
        toast.success(
          action === "in" ? `Checked in at ${formatTime(today.record?.checkInAt ?? new Date().toISOString())}.` : "Checked out. See you tomorrow.",
        ),
      onError: (err) => toast.error(errorMessage(err)),
    });

  const onBreak = (action: { start: BreakCategory } | "end") =>
    rest.mutate(action, {
      onSuccess: () => toast.success(action === "end" ? "Welcome back. Break ended." : `${BREAK_CATEGORY_LABEL[action.start]} started.`),
      onError: (err) => toast.error(errorMessage(err)),
    });
  const busy = check.isPending || rest.isPending;

  return (
    <section aria-labelledby="today-heading" className="rounded-xl border bg-card p-4 sm:p-5">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h2 id="today-heading" className="text-base font-semibold">
              {formatBusinessDay(data.day)}
            </h2>
            <AttendanceStatusBadge status={data.status} />
            {data.leaveHalf && <StatusBadge tone="warning">Half-day leave</StatusBadge>}
            {data.breakStartedAt && (
              <StatusBadge tone="info">
                {data.breakAuto ? "Automatic break" : `On ${BREAK_CATEGORY_LABEL[data.breakCategory].toLowerCase()}`} since {formatTime(data.breakStartedAt)}
              </StatusBadge>
            )}
          </div>
          <p className="mt-1 text-sm text-muted-foreground">Shift {shiftLabel(data.shiftStart, data.shiftEnd)}</p>
          <p className="mt-1 text-xs text-muted-foreground">
            Signing in checks you in. After {data.idleMinutes === 1 ? "1 minute" : `${data.idleMinutes} minutes`} with no keyboard, mouse or touch input in this app, a break starts by itself and ends when you
            are back; breaks are taken out of your hours.
          </p>
        </div>
        {!record && (
          <Button size="lg" onClick={() => onCheck("in")} disabled={busy}>
            <LogIn /> Check in
          </Button>
        )}
        {record && !record.checkOutAt && (
          <div className="flex flex-wrap gap-2">
            {data.breakStartedAt ? (
              <Button size="lg" onClick={() => onBreak("end")} disabled={busy}>
                <Play /> End break
              </Button>
            ) : (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button size="lg" variant="outline" disabled={busy}>
                    <Coffee /> Start break <ChevronDown />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-auto min-w-40">
                  <DropdownMenuLabel>What kind of break?</DropdownMenuLabel>
                  {BREAK_CATEGORIES.map((category) => (
                    <DropdownMenuItem key={category} onSelect={() => onBreak({ start: category })}>
                      {BREAK_CATEGORY_LABEL[category]}
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuContent>
              </DropdownMenu>
            )}
            <Button size="lg" variant="outline" onClick={() => onCheck("out")} disabled={busy}>
              <LogOut /> Check out
            </Button>
          </div>
        )}
      </div>
      {record && (
        <dl className="mt-4 grid grid-cols-2 gap-3 border-t pt-4 text-sm sm:grid-cols-5">
          <div>
            <dt className="text-xs text-muted-foreground">Checked in</dt>
            <dd className="tabular font-medium">{formatTime(record.checkInAt)}</dd>
          </div>
          <div>
            <dt className="text-xs text-muted-foreground">Checked out</dt>
            <dd className="tabular font-medium">
              {record.checkOutAt ? formatTime(record.checkOutAt) : "—"}
              {record.checkOutAt && record.checkOutBySignOut && <span className="block text-xs font-normal text-muted-foreground">{SIGN_OUT_CLOSE_NOTE}</span>}
            </dd>
          </div>
          <div>
            <dt className="text-xs text-muted-foreground">Breaks</dt>
            <dd className="tabular font-medium">
              {formatMinutes(record.breakMinutes)}
              {record.breakExcessMinutes > 0 && (
                <span className="block text-xs font-normal text-warning">{formatMinutes(record.breakExcessMinutes)} over lunch and tea allowance</span>
              )}
            </dd>
          </div>
          <div>
            <dt className="text-xs text-muted-foreground">Worked</dt>
            <dd className="tabular font-medium">{record.workedMinutes === null ? "—" : formatMinutes(record.workedMinutes)}</dd>
          </div>
          <div>
            <dt className="text-xs text-muted-foreground">Arrival</dt>
            <dd className={record.lateMinutes ? "font-medium text-warning" : "font-medium"}>{late ?? "—"}</dd>
          </div>
        </dl>
      )}
    </section>
  );
}
