"use client";

import { TIMESHEET_APPROVER_MAX, TIMESHEET_DAY_STATUS_LABEL, TIMESHEET_NOTE_MAX, TIMESHEET_STATUS_LABEL } from "@fa/shared";
import { CheckCircle2, RotateCcw, ShieldCheck } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { DetailList } from "@/components/patterns/detail-list";
import { Field } from "@/components/patterns/field";
import { Form, FormErrorNote } from "@/components/patterns/form";
import { LoadError } from "@/components/patterns/load-error";
import { StatusBadge } from "@/components/patterns/status-badge";
import { TicketEvidence } from "@/components/patterns/ticket-evidence";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Sheet, SheetBody, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { errorMessage } from "@/lib/api/errors";
import { clientCode } from "@/lib/codes";
import { formatBusinessDate, formatDateTimeWithYear, formatMonth, todayInIndia } from "@/lib/datetime";
import { saveBlob } from "@/lib/save-blob";
import { mutateThen } from "@/lib/mutate-then";
import { useCan } from "@/lib/permissions";
import { DayEditor } from "./day-editor";
import { STATUS_TONE, minutesLabel } from "./format";
import {
  useApproveTimesheet,
  useDownloadTimesheetEvidence,
  useReopenTimesheet,
  useReverseTimesheetApproval,
  useTimesheet,
  useUploadTimesheetEvidence,
  useVerifyTimesheet,
  type Timesheet,
} from "./queries";

/** One timesheet (T-898, D-309 to D-311): its days, the next step the API allows and the steps taken so far. `useCan` only hides controls. */
export function TimesheetSheet({ id, onOpenChange }: { id: string | null; onOpenChange: (open: boolean) => void }) {
  const { data, error, isPending } = useTimesheet(id);
  return (
    <Sheet open={id !== null} onOpenChange={onOpenChange}>
      <SheetContent size="lg">
        {error ? (
          <>
            <SheetHeader>
              <SheetTitle>Timesheet</SheetTitle>
              <SheetDescription className="sr-only">The timesheet could not be loaded.</SheetDescription>
            </SheetHeader>
            <SheetBody>
              <LoadError error={error} compact />
            </SheetBody>
          </>
        ) : isPending || !data ? (
          <>
            <SheetHeader>
              <SheetTitle className="sr-only">Timesheet</SheetTitle>
              <SheetDescription className="sr-only">Loading the timesheet.</SheetDescription>
              <Skeleton className="h-6 w-48" />
            </SheetHeader>
            <SheetBody className="gap-3">
              <Skeleton className="h-8" />
              <Skeleton className="h-40" />
            </SheetBody>
          </>
        ) : (
          <Detail key={data.id} sheet={data} />
        )}
      </SheetContent>
    </Sheet>
  );
}

function Detail({ sheet }: { sheet: Timesheet }) {
  const mayEdit = useCan("timesheets", "edit");
  const mayApprove = useCan("timesheets", "approve");
  const { summary } = sheet;
  const download = useDownloadTimesheetEvidence();
  const upload = useUploadTimesheetEvidence(sheet.id);
  return (
    <>
      <SheetHeader>
        <SheetTitle>{sheet.employee.name}</SheetTitle>
        <SheetDescription>
          {sheet.client.name} <span className="font-mono">{clientCode(sheet.client.code)}</span> · {sheet.deployment.site} · {formatMonth(sheet.month)}
        </SheetDescription>
      </SheetHeader>
      <SheetBody>
        <section aria-label="Summary" className="grid gap-4 rounded-lg border p-4">
          <div>
            <StatusBadge tone={STATUS_TONE[sheet.status]}>{TIMESHEET_STATUS_LABEL[sheet.status]}</StatusBadge>
          </div>
          <DetailList
            items={[
              { label: "Worked", value: <span className="tabular">{minutesLabel(summary.workedMinutes)}</span> },
              summary.missing > 0 && {
                label: "Still to record",
                value: (
                  <span className="text-warning tabular">
                    {summary.missing} {summary.missing === 1 ? "day" : "days"}
                  </span>
                ),
              },
              sheet.verification && { label: "Verified by", value: `${sheet.verification.by.name}, ${formatDateTimeWithYear(sheet.verification.at)}` },
            ]}
          />
          {/* The day counts are short numbers: two columns on a phone too, so the summary stays compact. */}
          <DetailList
            className="grid-cols-2"
            items={[
              { label: "Present", value: <span className="tabular">{summary.present}</span> },
              { label: "Half day", value: <span className="tabular">{summary.halfDays}</span> },
              { label: "Absent", value: <span className="tabular">{summary.absent}</span> },
              { label: "Leave", value: <span className="tabular">{summary.leave}</span> },
              { label: "Holiday", value: <span className="tabular">{summary.holiday}</span> },
              { label: "Week off", value: <span className="tabular">{summary.weekOff}</span> },
            ]}
          />
        </section>

        {sheet.approval && (
          <section aria-label="Client approval" className="grid gap-1 rounded-lg border border-success/40 bg-success-soft/40 p-3 text-sm">
            <p className="flex items-center gap-2 font-medium">
              <CheckCircle2 className="size-4 text-success" aria-hidden /> Approved by {sheet.approval.approverName} on {formatBusinessDate(sheet.approval.approvedOn)}
            </p>
            {sheet.approval.note && <p className="break-words">{sheet.approval.note}</p>}
            <p className="text-xs text-muted-foreground">
              Recorded by {sheet.approval.recordedBy.name}, {formatDateTimeWithYear(sheet.approval.recordedAt)}
            </p>
          </section>
        )}

        <section aria-label="Days" className="grid gap-2">
          <h3 className="text-overline text-muted-foreground uppercase">Days</h3>
          {mayEdit && sheet.status === "DRAFT" ? (
            <>
              <DayEditor key={sheet.updatedAt} sheet={sheet} />
            </>
          ) : sheet.days.length === 0 ? (
            <p className="text-sm text-muted-foreground">No days recorded.</p>
          ) : (
            <ul className="grid gap-1 text-sm">
              {sheet.days.map((d) => (
                <li key={d.day} className="flex flex-wrap justify-between gap-2 border-b py-1 last:border-b-0">
                  <span>{formatBusinessDate(d.day)}</span>
                  <span className="text-muted-foreground">
                    {TIMESHEET_DAY_STATUS_LABEL[d.status]}
                    {d.workedMinutes !== null && ` · ${minutesLabel(d.workedMinutes)}`}
                  </span>
                </li>
              ))}
            </ul>
          )}
          {mayApprove && sheet.status === "DRAFT" && <VerifyForm sheet={sheet} />}
        </section>

        {sheet.status !== "DRAFT" && (
          <section aria-label="Evidence" className="grid gap-2">
            <h3 className="text-overline text-muted-foreground uppercase">Client approval evidence</h3>
            <TicketEvidence
              evidence={sheet.evidence.map((e) => ({ id: e.id, fileName: e.fileName, sizeBytes: e.sizeBytes, uploadedAt: e.createdAt, byVendor: false }))}
              canAdd={mayEdit && sheet.status === "VERIFIED"}
              downloading={download.isPending}
              onDownload={(item) => download.mutate({ id: sheet.id, evidenceId: item.id }, { onSuccess: (blob) => saveBlob(blob, item.fileName), onError: (e) => toast.error(errorMessage(e)) })}
              upload={{ mutate: (file, options) => upload.mutate(file, options), isPending: upload.isPending, error: upload.error, reset: upload.reset }}
            />
          </section>
        )}

        {mayApprove && sheet.status === "VERIFIED" && <ApprovalForm sheet={sheet} />}
        {mayEdit && sheet.status === "VERIFIED" && <ReopenForm sheet={sheet} />}

        {mayApprove && sheet.status === "CLIENT_APPROVED" && <ReverseApprovalForm sheet={sheet} />}

        <section aria-label="History" className="grid gap-2">
          <h3 className="text-overline text-muted-foreground uppercase">History</h3>
          <ol className="grid gap-1 text-sm">
            {[...sheet.changes].reverse().map((c) => (
              <li key={c.createdAt + c.toStatus} className="grid gap-0.5 border-b py-1 last:border-b-0">
                <p>
                  {c.fromStatus ? `${TIMESHEET_STATUS_LABEL[c.fromStatus]} to ` : "Started as "}
                  {TIMESHEET_STATUS_LABEL[c.toStatus]}
                </p>
                <p className="text-xs text-muted-foreground">
                  {c.changedBy.name}, {formatDateTimeWithYear(c.createdAt)}
                </p>
                {c.note && <p className="break-words text-xs">{c.note}</p>}
              </li>
            ))}
          </ol>
        </section>
      </SheetBody>
    </>
  );
}

/** Draft to verified. The API refuses while a day the deployment runs that month is not recorded. */
function VerifyForm({ sheet }: { sheet: Timesheet }) {
  const verify = useVerifyTimesheet();
  const [note, setNote] = useState("");
  return (
    <Form
      error={verify.error}
      onSubmit={(event) => {
        event.preventDefault();
        void mutateThen(verify, { id: sheet.id, note }, { onSuccess: () => toast.success("Timesheet verified.") });
      }}
      className="grid gap-2 rounded-lg bg-muted/50 p-3"
    >
      <Field id="verifyNote" name="note" label="Verification note" hint="Optional: what you checked the days against.">
        <Textarea id="verifyNote" rows={2} maxLength={TIMESHEET_NOTE_MAX} value={note} onChange={(event) => setNote(event.target.value)} />
      </Field>
      <FormErrorNote />
      <Button type="submit" size="sm" className="w-fit" disabled={verify.isPending || sheet.summary.missing > 0}>
        <ShieldCheck /> {verify.isPending ? "Verifying…" : "Verify timesheet"}
      </Button>
      {sheet.summary.missing > 0 && <p className="text-xs text-muted-foreground">Record and save every day first.</p>}
    </Form>
  );
}

/** Verified to client approved: who approved at the client and when. At least one evidence file must be attached first. */
function ApprovalForm({ sheet }: { sheet: Timesheet }) {
  const approve = useApproveTimesheet();
  const [approverName, setApproverName] = useState("");
  const [approvedOn, setApprovedOn] = useState(todayInIndia());
  const [note, setNote] = useState("");
  return (
    <Form
      error={approve.error}
      onSubmit={(event) => {
        event.preventDefault();
        void mutateThen(approve, { id: sheet.id, approverName, approvedOn, note }, { onSuccess: () => toast.success("Client approval recorded.") });
      }}
      className="grid gap-3 rounded-lg bg-muted/50 p-3"
    >
      <h3 className="text-sm font-medium">Record the client&apos;s approval</h3>
      <div className="grid grid-cols-[minmax(0,1fr)] gap-3 sm:grid-cols-2">
        <Field id="approverName" label="Approved by" required hint="The person at the client who approved.">
          <Input id="approverName" required maxLength={TIMESHEET_APPROVER_MAX} autoComplete="off" value={approverName} onChange={(event) => setApproverName(event.target.value)} />
        </Field>
        <Field id="approvedOn" label="Approved on" required>
          <Input id="approvedOn" type="date" required min={`${sheet.month}-01`} max={todayInIndia()} value={approvedOn} onChange={(event) => setApprovedOn(event.target.value)} />
        </Field>
      </div>
      <Field id="approvalNote" name="note" label="Note">
        <Textarea id="approvalNote" rows={2} maxLength={TIMESHEET_NOTE_MAX} value={note} onChange={(event) => setNote(event.target.value)} />
      </Field>
      <FormErrorNote />
      <Button type="submit" size="sm" className="w-fit" disabled={approve.isPending || sheet.evidence.length === 0 || approverName.trim() === ""}>
        <CheckCircle2 /> {approve.isPending ? "Recording…" : "Record approval"}
      </Button>
      {sheet.evidence.length === 0 && <p className="text-xs text-muted-foreground">Attach the client&apos;s approval above first.</p>}
    </Form>
  );
}

/** Verified back to draft, with a reason that goes to the history. */
function ReopenForm({ sheet }: { sheet: Timesheet }) {
  const reopen = useReopenTimesheet();
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState("");
  if (!open) {
    return (
      <Button type="button" variant="outline" size="sm" className="w-fit" onClick={() => setOpen(true)}>
        <RotateCcw /> Reopen to correct days
      </Button>
    );
  }
  return (
    <Form
      error={reopen.error}
      onSubmit={(event) => {
        event.preventDefault();
        void mutateThen(reopen, { id: sheet.id, note }, { onSuccess: () => toast.success("Timesheet reopened as a draft.") });
      }}
      className="grid gap-2 rounded-lg bg-muted/50 p-3"
    >
      <Field id="reopenNote" name="note" label="Why reopen?" required>
        <Textarea id="reopenNote" rows={2} required maxLength={TIMESHEET_NOTE_MAX} value={note} onChange={(event) => setNote(event.target.value)} />
      </Field>
      <FormErrorNote />
      <div className="flex gap-2">
        <Button type="submit" size="sm" disabled={reopen.isPending || note.trim() === ""}>
          {reopen.isPending ? "Reopening…" : "Reopen"}
        </Button>
        <Button type="button" variant="outline" size="sm" onClick={() => setOpen(false)}>
          Cancel
        </Button>
      </div>
    </Form>
  );
}

/** Client approved back to verified, with a reason that goes to the history. Refused by the API while an invoice bills the month. */
function ReverseApprovalForm({ sheet }: { sheet: Timesheet }) {
  const reverse = useReverseTimesheetApproval();
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState("");
  if (!open) {
    return (
      <Button type="button" variant="outline" size="sm" className="w-fit" onClick={() => setOpen(true)}>
        <RotateCcw /> Reverse approval to correct
      </Button>
    );
  }
  return (
    <Form
      error={reverse.error}
      onSubmit={(event) => {
        event.preventDefault();
        void mutateThen(reverse, { id: sheet.id, note }, { onSuccess: () => toast.success("Approval reversed. The timesheet is verified again.") });
      }}
      className="grid gap-2 rounded-lg bg-muted/50 p-3"
    >
      <p className="text-sm text-muted-foreground">The cost sheet and the next invoice stop counting this month until it is approved again. The evidence stays.</p>
      <Field id="reverseNote" name="note" label="Why reverse the approval?" required>
        <Textarea id="reverseNote" rows={2} required maxLength={TIMESHEET_NOTE_MAX} value={note} onChange={(event) => setNote(event.target.value)} />
      </Field>
      <FormErrorNote />
      <div className="flex gap-2">
        <Button type="submit" size="sm" disabled={reverse.isPending || note.trim() === ""}>
          {reverse.isPending ? "Reversing…" : "Reverse approval"}
        </Button>
        <Button type="button" variant="outline" size="sm" onClick={() => setOpen(false)}>
          Cancel
        </Button>
      </div>
    </Form>
  );
}
