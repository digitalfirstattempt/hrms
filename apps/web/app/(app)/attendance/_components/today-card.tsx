"use client";

import { ATTENDANCE_STATUS_LABEL } from "@fa/shared";
import { LogIn, LogOut } from "lucide-react";
import { toast } from "sonner";
import { StatusBadge } from "@/components/patterns/status-badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { errorMessage } from "@/lib/api/errors";
import { formatTime } from "@/lib/dates";
import { formatBusinessDate } from "@/lib/datetime";
import { ATTENDANCE_TONE, formatMinutes, lateLabel, shiftLabel } from "./format";
import { useCheck, useTodayAttendance } from "./queries";

/** Today's check-in: status, shift, times and the one button that moves the day on. */
export function TodayCard() {
  const { data, isPending, error } = useTodayAttendance();
  const check = useCheck();

  if (error) {
    return (
      <p role="alert" className="rounded-md bg-danger-soft px-3 py-2 text-sm text-danger">
        {errorMessage(error)}
      </p>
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

  return (
    <section aria-labelledby="today-heading" className="rounded-xl border bg-card p-4 sm:p-5">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h2 id="today-heading" className="text-base font-semibold">
              {formatBusinessDate(data.day)}
            </h2>
            <StatusBadge tone={ATTENDANCE_TONE[data.status]}>{ATTENDANCE_STATUS_LABEL[data.status]}</StatusBadge>
          </div>
          <p className="mt-1 text-sm text-muted-foreground">Shift {shiftLabel(data.shiftStart, data.shiftEnd)}</p>
        </div>
        {!record && (
          <Button size="lg" onClick={() => onCheck("in")} disabled={check.isPending}>
            <LogIn /> Check in
          </Button>
        )}
        {record && !record.checkOutAt && (
          <Button size="lg" variant="outline" onClick={() => onCheck("out")} disabled={check.isPending}>
            <LogOut /> Check out
          </Button>
        )}
      </div>
      {record && (
        <dl className="mt-4 grid grid-cols-2 gap-3 border-t pt-4 text-sm sm:grid-cols-4">
          <div>
            <dt className="text-xs text-muted-foreground">Checked in</dt>
            <dd className="tabular font-medium">{formatTime(record.checkInAt)}</dd>
          </div>
          <div>
            <dt className="text-xs text-muted-foreground">Checked out</dt>
            <dd className="tabular font-medium">{record.checkOutAt ? formatTime(record.checkOutAt) : "—"}</dd>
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
