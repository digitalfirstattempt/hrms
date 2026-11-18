"use client";

import { LOGIN_WINDOW_MAX_DAYS, LOGIN_WINDOW_REASON_MAX } from "@fa/shared";
import { CalendarClock } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Field } from "@/components/patterns/field";
import { Form, FormErrorNote } from "@/components/patterns/form";
import { LoadError } from "@/components/patterns/load-error";
import { Pager } from "@/components/patterns/pager";
import { StatusBadge } from "@/components/patterns/status-badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { errorMessage } from "@/lib/api/errors";
import { formatBusinessDate, formatDateTimeWithYear, shiftDay, todayInIndia } from "@/lib/datetime";
import { useClampPage } from "@/lib/pagination";
import { useCreateLoginWindow, useLoginWindows, useRevokeLoginWindow, type LoginWindow } from "./queries";

const PAGE_SIZE = 5;

/** Where a window stands: withdrawn, in force today, still to come or over. */
function windowState(window: LoginWindow, today: string) {
  if (window.revokedAt) return { label: "Revoked", tone: "neutral" as const };
  if (window.active) return { label: "In force", tone: "success" as const };
  if (window.startDate > today) return { label: "Upcoming", tone: "info" as const };
  return { label: "Ended", tone: "neutral" as const };
}

/**
 * A person's temporary sign-in windows (T-1696, T-1635, D-1642): the dates in which they may sign in outside their shift.
 * The Owner, or a Manager for the people in their chain, approves one (today or later, at most `LOGIN_WINDOW_MAX_DAYS`
 * days, with a reason) and revokes one still standing. The caller renders it only for those roles and people; the API
 * answers 403 or 404 to anyone else. `mayApprove` is false for an archived person (the list stays).
 */
export function EmployeeLoginWindows({ employeeId, employeeName, mayApprove }: { employeeId: string; employeeName: string; mayApprove: boolean }) {
  const [page, setPage] = useState(1);
  const { data, error, isPending } = useLoginWindows(employeeId, page, PAGE_SIZE);
  useClampPage(data, setPage);
  const [approving, setApproving] = useState(false);
  const [revoking, setRevoking] = useState<LoginWindow | null>(null);
  const today = todayInIndia();

  return (
    <section aria-labelledby={`login-windows-${employeeId}`} className="grid grid-cols-[minmax(0,1fr)] gap-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h3 id={`login-windows-${employeeId}`} className="text-sm font-semibold">
            Sign-in windows
          </h3>
          <p className="text-xs text-muted-foreground">Dates on which {employeeName} may sign in outside their shift. Each approval is logged.</p>
        </div>
        {mayApprove && !approving && (
          <Button type="button" size="sm" variant="outline" onClick={() => setApproving(true)}>
            <CalendarClock /> Approve window
          </Button>
        )}
      </div>
      {mayApprove && approving && (
        <ApproveWindowForm
          employeeId={employeeId}
          employeeName={employeeName}
          onDone={() => {
            setApproving(false);
            setPage(1);
          }}
        />
      )}
      {error ? (
        <LoadError error={error} compact />
      ) : isPending ? (
        <Skeleton className="h-14" />
      ) : data.items.length === 0 ? (
        <p className="rounded-xl border border-dashed px-4 py-6 text-center text-sm text-muted-foreground">No sign-in windows.</p>
      ) : (
        <>
          <ul className="grid gap-2">
            {data.items.map((window) => {
              const state = windowState(window, today);
              const standing = window.revokedAt === null && window.endDate >= today;
              return (
                <li key={window.id} className="grid gap-1 rounded-lg border px-3 py-2 text-sm">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="min-w-0 font-medium">
                      {window.startDate === window.endDate ? formatBusinessDate(window.startDate) : `${formatBusinessDate(window.startDate)} to ${formatBusinessDate(window.endDate)}`}
                    </p>
                    <div className="flex items-center gap-2">
                      <StatusBadge tone={state.tone}>{state.label}</StatusBadge>
                      {standing && (
                        <Button type="button" variant="outline" size="sm" aria-label={`Revoke the window from ${formatBusinessDate(window.startDate)}`} onClick={() => setRevoking(window)}>
                          Revoke
                        </Button>
                      )}
                    </div>
                  </div>
                  <p className="break-words text-xs">{window.reason}</p>
                  <p className="text-xs text-muted-foreground">
                    Approved by {window.grantedBy.name}
                    {window.revokedAt && ` · revoked ${formatDateTimeWithYear(window.revokedAt)}`}
                  </p>
                </li>
              );
            })}
          </ul>
          {data.total > data.pageSize && <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={setPage} />}
        </>
      )}
      <RevokeWindowDialog employeeName={employeeName} window={revoking} onOpenChange={(open) => !open && setRevoking(null)} />
    </section>
  );
}

function ApproveWindowForm({ employeeId, employeeName, onDone }: { employeeId: string; employeeName: string; onDone: () => void }) {
  const create = useCreateLoginWindow();
  const today = todayInIndia();
  const [startDate, setStartDate] = useState(today);
  const [endDate, setEndDate] = useState(today);
  const [reason, setReason] = useState("");

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    create.mutate(
      { userId: employeeId, startDate, endDate, reason },
      {
        onSuccess: () => {
          toast.success(`${employeeName} may sign in outside their shift on those dates.`);
          onDone();
        },
      },
    );
  };

  return (
    <Form error={create.error} onSubmit={onSubmit} className="grid gap-3 rounded-lg bg-muted/50 p-3">
      <div className="grid gap-3 sm:grid-cols-2">
        <Field id="lw-start" label="First day" required>
          <Input
            id="lw-start"
            name="startDate"
            type="date"
            required
            min={today}
            value={startDate}
            onChange={(event) => {
              setStartDate(event.target.value);
              if (endDate < event.target.value) setEndDate(event.target.value);
            }}
          />
        </Field>
        <Field id="lw-end" label="Last day" required hint={`At most ${LOGIN_WINDOW_MAX_DAYS} days.`}>
          <Input
            id="lw-end"
            name="endDate"
            type="date"
            required
            min={startDate}
            max={startDate ? shiftDay(startDate, LOGIN_WINDOW_MAX_DAYS - 1) : undefined}
            value={endDate}
            onChange={(event) => setEndDate(event.target.value)}
          />
        </Field>
      </div>
      <Field id="lw-reason" label="Reason" required>
        <Textarea id="lw-reason" name="reason" rows={2} required maxLength={LOGIN_WINDOW_REASON_MAX} value={reason} onChange={(event) => setReason(event.target.value)} />
      </Field>
      <FormErrorNote />
      <div className="flex gap-2">
        <Button type="submit" size="sm" disabled={create.isPending}>
          {create.isPending ? "Approving…" : "Approve"}
        </Button>
        <Button type="button" variant="outline" size="sm" onClick={onDone}>
          Cancel
        </Button>
      </div>
    </Form>
  );
}

function RevokeWindowDialog({ employeeName, window, onOpenChange }: { employeeName: string; window: LoginWindow | null; onOpenChange: (open: boolean) => void }) {
  const revoke = useRevokeLoginWindow();
  return (
    <Dialog
      open={window !== null}
      onOpenChange={(open) => {
        onOpenChange(open);
        if (!open) revoke.reset();
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Revoke this sign-in window?</DialogTitle>
          <DialogDescription>{`${employeeName} can no longer sign in outside their shift on these dates. The window stays in the list as revoked.`}</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button
            type="button"
            variant="destructive"
            disabled={revoke.isPending || window === null}
            onClick={() =>
              window &&
              revoke.mutate(window, {
                onSuccess: () => {
                  toast.success("Sign-in window revoked.");
                  onOpenChange(false);
                },
                onError: (e) => toast.error(errorMessage(e)),
              })
            }
          >
            {revoke.isPending ? "Revoking…" : "Revoke"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
