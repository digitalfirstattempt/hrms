"use client";

import { LEAVE_STATUS_LABEL, ROLE_LABEL } from "@fa/shared";
import { Check, X } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { DetailList } from "@/components/patterns/detail-list";
import { StatusBadge } from "@/components/patterns/status-badge";
import { ErrorNote } from "@/components/patterns/error-note";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Sheet, SheetBody, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Textarea } from "@/components/ui/textarea";
import { errorMessage } from "@/lib/api/errors";
import { formatBusinessDay, formatDateTime } from "@/lib/datetime";
import { formatLeaveDays, halfNote, LEAVE_TONE, leaveCode } from "./format";
import { useChangeLeave, type Leave } from "./queries";

/** One leave request: dates, reason, the status log, and approve / reject / cancel when the API allows it. */
export function LeaveDetailSheet({ leave, onOpenChange }: { leave: Leave | null; onOpenChange: (open: boolean) => void }) {
  return (
    <Sheet open={leave !== null} onOpenChange={onOpenChange}>
      <SheetContent>
        {leave && <LeaveDetail key={leave.id} leave={leave} onDone={() => onOpenChange(false)} />}
      </SheetContent>
    </Sheet>
  );
}

function LeaveDetail({ leave, onDone }: { leave: Leave; onDone: () => void }) {
  const change = useChangeLeave();
  const [note, setNote] = useState("");
  const [noteError, setNoteError] = useState<string | null>(null);
  const acts = leave.canDecide || leave.canCancel;

  const onAct = (action: "approve" | "reject" | "cancel") => {
    if (action === "reject" && !note.trim()) {
      setNoteError("Give a reason for rejecting.");
      return;
    }
    setNoteError(null);
    change.mutate(
      { id: leave.id, action, note: note.trim() },
      {
        onSuccess: (changed) => {
          toast.success(`Leave ${leaveCode(changed.code)} ${LEAVE_STATUS_LABEL[changed.status].toLowerCase()}.`);
          onDone();
        },
      },
    );
  };

  return (
    <>
      <SheetHeader>
        <p className="font-mono text-xs text-muted-foreground">{leaveCode(leave.code)}</p>
        <SheetTitle>
          {formatBusinessDay(leave.startDate)}
          {leave.endDate !== leave.startDate && ` – ${formatBusinessDay(leave.endDate)}`}
        </SheetTitle>
        <SheetDescription>
          {leave.person.name} · {ROLE_LABEL[leave.person.role]}
        </SheetDescription>
      </SheetHeader>
      <SheetBody className="gap-5">
        <DetailList
          items={[
            { label: "Leave type", value: `${leave.leaveType.name}${leave.leaveType.paid ? "" : " (unpaid)"}` },
            { label: "Days", value: `${formatLeaveDays(leave.days)}${halfNote(leave)}` },
            { label: "Status", value: <StatusBadge tone={LEAVE_TONE[leave.status]}>{LEAVE_STATUS_LABEL[leave.status]}</StatusBadge> },
            { label: "Reason", value: leave.reason, wide: true },
          ]}
        />
        <section aria-labelledby="leave-history">
          <h3 id="leave-history" className="text-overline mb-2 text-muted-foreground uppercase">
            History
          </h3>
          <ol className="grid gap-3 border-l pl-4">
            {leave.history.map((step) => (
              <li key={step.id} className="text-sm">
                <p>
                  <span className="font-medium">{step.fromStatus ? LEAVE_STATUS_LABEL[step.toStatus] : "Asked"}</span> by {step.changedBy.name}
                </p>
                <p className="text-xs text-muted-foreground">{formatDateTime(step.createdAt)}</p>
                {step.note && <p className="mt-1 break-words text-muted-foreground">“{step.note}”</p>}
              </li>
            ))}
          </ol>
        </section>
        {acts && (
          <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-2">
            <Label htmlFor="leave-note">Note</Label>
            <Textarea
              id="leave-note"
              value={note}
              onChange={(event) => setNote(event.target.value)}
              maxLength={500}
              placeholder={leave.canDecide ? "Optional to approve, needed to reject" : "Optional"}
              aria-invalid={noteError ? true : undefined}
              aria-describedby={noteError ? "leave-note-error" : undefined}
            />
            {noteError && (
              <p id="leave-note-error" className="text-xs text-danger">
                {noteError}
              </p>
            )}
          </div>
        )}
        {change.isError && (
          <ErrorNote>
            {errorMessage(change.error)}
          </ErrorNote>
        )}
      </SheetBody>
      {acts && (
        <SheetFooter>
          {leave.canCancel && (
            <Button type="button" variant="outline" disabled={change.isPending} onClick={() => onAct("cancel")}>
              Cancel leave
            </Button>
          )}
          {leave.canDecide && (
            <>
              <Button type="button" variant="outline" disabled={change.isPending} onClick={() => onAct("reject")}>
                <X /> Reject
              </Button>
              <Button type="button" disabled={change.isPending} onClick={() => onAct("approve")}>
                <Check /> Approve
              </Button>
            </>
          )}
        </SheetFooter>
      )}
    </>
  );
}
