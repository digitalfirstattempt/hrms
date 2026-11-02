"use client";

import {
  DEFAULT_PAGE_SIZE,
  SCHEDULE_RUN_STATUS_LABEL,
  SCHEDULE_WINDOW_LABEL,
  isOwner,
  type ScheduleRunStatus,
} from "@fa/shared";
import { CalendarClock, Pause, Play, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { ArchiveDialog } from "@/components/patterns/archive-dialog";
import { EmptyState } from "@/components/patterns/empty-state";
import { LoadError } from "@/components/patterns/load-error";
import { Pager } from "@/components/patterns/pager";
import { StatusBadge, type Tone } from "@/components/patterns/status-badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { errorMessage } from "@/lib/api/errors";
import { formatDateTimeWithYear } from "@/lib/datetime";
import { useClampPage } from "@/lib/pagination";
import { useCurrentUser } from "@/lib/session";
import {
  recipientsText,
  scheduleReportName,
  scheduleWhen,
} from "./schedule-format";
import { ScheduleFormSheet } from "./schedule-form-sheet";
import {
  useChangeSchedule,
  useSchedules,
  type Schedule,
} from "./schedule-queries";

const RUN_TONE: Record<ScheduleRunStatus, Tone> = {
  PENDING: "warning",
  SENT: "success",
  FAILED: "danger",
};

/**
 * The Schedules tab of Reports (T-811, F-075): saved schedules that email a report as a CSV, with their next send
 * and last run. The Owner sees everyone's, a Manager their own. The API picks the dates, builds the file as the schedule's
 * owner and sends it; this tab only saves, pauses and deletes, and prints what the API returns.
 */
export function SchedulesTab() {
  const me = useCurrentUser();
  const [page, setPage] = useState(1);
  const { data, error, isPending, isFetching, refetch } = useSchedules({
    page,
    pageSize: DEFAULT_PAGE_SIZE,
  });
  const change = useChangeSchedule();
  const [adding, setAdding] = useState(false);
  const [deleting, setDeleting] = useState<Schedule | null>(null);
  useClampPage(data, setPage);
  const showOwner = isOwner(me.role);

  const onPauseOrResume = (schedule: Schedule) =>
    change.mutate(
      { id: schedule.id, action: schedule.paused ? "resume" : "pause" },
      {
        onSuccess: () =>
          toast.success(
            schedule.paused ? "Schedule resumed." : "Schedule paused.",
          ),
        onError: (e) => toast.error(errorMessage(e)),
      },
    );

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <p className="text-sm text-muted-foreground">
          Email a report as a CSV every week or month. The file holds only the
          rows you can see in the report, for {SCHEDULE_WINDOW_LABEL.WEEKLY}{" "}
          (weekly) or {SCHEDULE_WINDOW_LABEL.MONTHLY} (monthly).
        </p>
        <Button onClick={() => setAdding(true)} className="shrink-0">
          <Plus /> New schedule
        </Button>
      </div>
      {error ? (
        <LoadError error={error} onRetry={() => void refetch()} />
      ) : isPending ? (
        <div className="grid gap-2 rounded-xl border bg-card p-4">
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-10" />
          ))}
        </div>
      ) : data.items.length === 0 ? (
        <EmptyState
          icon={CalendarClock}
          title="No schedules yet"
          hint="Save a schedule and the report arrives in the inbox of the people you choose, on time."
        />
      ) : (
        <div className="rounded-xl border bg-card">
          <Table aria-busy={isFetching}>
            <TableHeader>
              <TableRow>
                <TableHead className="text-overline uppercase">
                  Report
                </TableHead>
                {showOwner && (
                  <TableHead className="text-overline uppercase">
                    Set up by
                  </TableHead>
                )}
                <TableHead className="text-overline uppercase">
                  Next send
                </TableHead>
                <TableHead className="text-overline uppercase">
                  Last run
                </TableHead>
                <TableHead className="text-right text-overline uppercase">
                  <span className="sr-only">Actions</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {data.items.map((schedule) => (
                <TableRow key={schedule.id}>
                  <TableCell className="min-w-52 whitespace-normal">
                    <p className="font-medium">
                      {scheduleReportName(schedule)}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {scheduleWhen(schedule)}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      To {recipientsText(schedule.recipients)}
                    </p>
                  </TableCell>
                  {showOwner && (
                    <TableCell className="whitespace-nowrap">
                      {schedule.owner.name}
                    </TableCell>
                  )}
                  <TableCell className="whitespace-nowrap">
                    {schedule.nextDueAt ? (
                      formatDateTimeWithYear(schedule.nextDueAt)
                    ) : (
                      <StatusBadge>Paused</StatusBadge>
                    )}
                  </TableCell>
                  <TableCell className="min-w-44 whitespace-normal">
                    {schedule.lastRun ? (
                      <div className="grid gap-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <StatusBadge tone={RUN_TONE[schedule.lastRun.status]}>
                            {SCHEDULE_RUN_STATUS_LABEL[schedule.lastRun.status]}
                          </StatusBadge>
                          <span className="text-xs text-muted-foreground">
                            {formatDateTimeWithYear(schedule.lastRun.dueAt)}
                          </span>
                        </div>
                        {schedule.lastRun.error ? (
                          <p className="text-xs text-danger">
                            {schedule.lastRun.error}
                          </p>
                        ) : schedule.lastRun.rowCount !== null ? (
                          <p className="text-xs text-muted-foreground">
                            {schedule.lastRun.rowCount}{" "}
                            {schedule.lastRun.rowCount === 1 ? "row" : "rows"}{" "}
                            to {schedule.lastRun.recipientCount}{" "}
                            {schedule.lastRun.recipientCount === 1
                              ? "person"
                              : "people"}
                          </p>
                        ) : null}
                      </div>
                    ) : (
                      <span className="text-sm text-muted-foreground">
                        Not sent yet
                      </span>
                    )}
                  </TableCell>
                  <TableCell className="text-right whitespace-nowrap">
                    <Button
                      variant="ghost"
                      size="sm"
                      disabled={change.isPending}
                      onClick={() => onPauseOrResume(schedule)}
                      aria-label={`${schedule.paused ? "Resume" : "Pause"} ${scheduleReportName(schedule)}`}
                    >
                      {schedule.paused ? <Play /> : <Pause />}{" "}
                      {schedule.paused ? "Resume" : "Pause"}
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => setDeleting(schedule)}
                      aria-label={`Delete ${scheduleReportName(schedule)}`}
                    >
                      <Trash2 /> Delete
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          <div className="border-t px-4 py-3">
            <Pager
              page={data.page}
              pageSize={data.pageSize}
              total={data.total}
              onPage={setPage}
            />
          </div>
        </div>
      )}
      <p className="text-xs text-muted-foreground">
        Times are India time. Sent means the mail server accepted it, not that
        the person read it. A time that passed while a schedule was paused, or
        before it was saved, is never sent later.
      </p>
      <ScheduleFormSheet open={adding} onOpenChange={setAdding} />
      <ArchiveDialog
        open={deleting !== null}
        onOpenChange={(open) => !open && setDeleting(null)}
        title="Delete this schedule?"
        description={
          deleting
            ? `${scheduleReportName(deleting)}, ${scheduleWhen(deleting).toLowerCase()}, stops for good. Reports already sent stay in the inboxes they went to.`
            : ""
        }
        confirmLabel="Delete schedule"
        pendingLabel="Deleting…"
        pending={change.isPending}
        onConfirm={() => {
          if (!deleting) return;
          change.mutate(
            { id: deleting.id, action: "archive" },
            {
              onSuccess: () => {
                toast.success("Schedule deleted.");
                setDeleting(null);
              },
              onError: (e) => toast.error(errorMessage(e)),
            },
          );
        }}
      />
    </div>
  );
}
