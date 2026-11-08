"use client";

import { useState } from "react";
import {
  COLLECTION_NOTE_MAX,
  COMMITMENT_OUTCOMES,
  COMMITMENT_MAX_DAYS_AHEAD,
  COMMITMENT_STATUS_LABEL,
  INVOICE_STANDING_LABEL,
  type CommitmentOutcome,
  type CommitmentStatus,
} from "@fa/shared";
import { BellRing, CheckCircle2, Siren } from "lucide-react";
import { toast } from "sonner";
import { Field } from "@/components/patterns/field";
import { Form, FormErrorNote } from "@/components/patterns/form";
import { InvoiceEmailDialog } from "@/components/patterns/invoice-email-dialog";
import { LoadError } from "@/components/patterns/load-error";
import { Pager } from "@/components/patterns/pager";
import { StatusBadge } from "@/components/patterns/status-badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { formatBusinessDate, formatDateTime, formatDateTimeWithYear, shiftDay, todayInIndia } from "@/lib/datetime";
import { formatPaise, paiseToRupeeInput, rupeeInputToPaise } from "@/lib/money";
import { useClampPage } from "@/lib/pagination";
import {
  useCloseCommitment,
  useCollectionEscalations,
  useCommitments,
  useRaiseCollectionEscalation,
  useRecordCommitment,
  useResolveCollectionEscalation,
  type CollectionEscalation,
  type CollectionRow,
  type Commitment,
} from "./queries";

const COMMITMENT_TONE: Record<CommitmentStatus, "info" | "success" | "danger" | "neutral"> = {
  OPEN: "info",
  KEPT: "success",
  BROKEN: "danger",
  CANCELLED: "neutral",
};

/** The follow-up of one overdue invoice: reminders, promises to pay and escalations (T-861, D-177 to D-179). */
export function FollowUpSheet({
  row,
  canWrite,
  canResolve,
  onOpenChange,
}: {
  row: CollectionRow | null;
  canWrite: boolean;
  canResolve: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  return (
    <Sheet open={row !== null} onOpenChange={onOpenChange}>
      <SheetContent className="overflow-y-auto data-[side=right]:w-full data-[side=right]:sm:max-w-lg">
        {row && <FollowUp key={row.invoiceId} row={row} canWrite={canWrite} canResolve={canResolve} />}
      </SheetContent>
    </Sheet>
  );
}

function FollowUp({ row, canWrite, canResolve }: { row: CollectionRow; canWrite: boolean; canResolve: boolean }) {
  const [reminding, setReminding] = useState(false);
  return (
    <>
      <SheetHeader>
        <p className="font-mono text-xs text-muted-foreground">{row.number}</p>
        <SheetTitle>{row.clientName}</SheetTitle>
        <SheetDescription>
          Due {formatBusinessDate(row.dueDate)}
          {row.standing === "OVERDUE" ? ` · ${row.daysOverdue} ${row.daysOverdue === 1 ? "day" : "days"} overdue` : ` · ${INVOICE_STANDING_LABEL[row.standing].toLowerCase()}, close what is still open`}
        </SheetDescription>
      </SheetHeader>
      <div className="grid grid-cols-[minmax(0,1fr)] gap-6 px-4 pb-6">
        <div className="flex items-end justify-between gap-3">
          <div>
            <p className="text-xs text-muted-foreground">Invoice still owed of {formatPaise(row.totalPaise)}</p>
            <p className="tabular text-2xl font-semibold tracking-tight">{formatPaise(row.outstandingPaise)}</p>
            {row.debitOwedPaise > 0 ? (
              <p className="text-xs text-muted-foreground tabular">
                plus {formatPaise(row.debitOwedPaise)} debit note, {formatPaise(row.outstandingPaise + row.debitOwedPaise)} in all. A promise covers the invoice amount only.
              </p>
            ) : null}
          </div>
        </div>

        <section aria-labelledby="follow-up-reminders" className="grid gap-2">
          <div className="flex items-center justify-between gap-2">
            <h3 id="follow-up-reminders" className="text-overline text-muted-foreground uppercase">
              Reminders
            </h3>
            {canWrite && row.standing === "OVERDUE" && !row.disputed && (
              <Button type="button" variant="outline" size="sm" onClick={() => setReminding(true)}>
                <BellRing /> Send reminder
              </Button>
            )}
          </div>
          {row.disputed && <p className="text-sm text-muted-foreground">Disputed. Reminders and escalations are paused until the dispute ends.</p>}
          <p className="text-sm">
            {row.reminders.count === 0
              ? "No reminder sent yet."
              : `${row.reminders.count} sent${row.reminders.lastAt ? `, the last on ${formatDateTime(row.reminders.lastAt)}` : ""}.`}
          </p>
        </section>

        <Commitments row={row} canWrite={canWrite} />
        <Escalations row={row} canWrite={canWrite} canResolve={canResolve} />
      </div>
      <InvoiceEmailDialog
        invoice={reminding ? { id: row.invoiceId, number: row.number, client: { name: row.clientName } } : null}
        kind="REMINDER"
        onOpenChange={(open) => !open && setReminding(false)}
      />
    </>
  );
}

function Commitments({ row, canWrite }: { row: CollectionRow; canWrite: boolean }) {
  const [page, setPage] = useState(1);
  // `"new"` = the record form; a commitment = its close form, shown in place of its row.
  const [editing, setEditing] = useState<Commitment | "new" | null>(null);
  const { data, isPending, error } = useCommitments(row.invoiceId, page);
  useClampPage(data, setPage);

  return (
    <section aria-labelledby="follow-up-commitments" className="grid grid-cols-[minmax(0,1fr)] gap-3">
      <div className="flex items-center justify-between gap-2">
        <h3 id="follow-up-commitments" className="text-overline text-muted-foreground uppercase">
          Payment commitments
        </h3>
        {canWrite && row.standing === "OVERDUE" && !row.commitment && editing !== "new" && (
          <Button type="button" variant="outline" size="sm" onClick={() => setEditing("new")}>
            Record commitment
          </Button>
        )}
      </div>
      {editing === "new" && <CommitmentForm row={row} onDone={() => setEditing(null)} />}
      {error ? (
        <LoadError error={error} compact />
      ) : isPending ? (
        <Skeleton className="h-16" />
      ) : data.items.length === 0 ? (
        <p className="rounded-xl border border-dashed px-4 py-6 text-center text-sm text-muted-foreground">
          {canWrite ? "No commitment yet. Record what the client promised to pay and by when." : "No commitments."}
        </p>
      ) : (
        <>
          <ul className="grid gap-2">
            {data.items.map((commitment) =>
              editing !== "new" && editing?.id === commitment.id ? (
                <li key={commitment.id}>
                  <CloseCommitmentForm invoiceId={row.invoiceId} commitment={commitment} onDone={() => setEditing(null)} />
                </li>
              ) : (
                <li key={commitment.id} className="grid gap-1 rounded-xl border bg-card p-3 text-sm">
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <StatusBadge tone={commitment.missed ? "danger" : COMMITMENT_TONE[commitment.status]}>
                        {commitment.missed ? "Missed" : COMMITMENT_STATUS_LABEL[commitment.status]}
                      </StatusBadge>
                      <span className="tabular font-medium">{formatPaise(commitment.amountPaise)}</span>
                      <span className="text-muted-foreground">by {formatBusinessDate(commitment.promisedOn)}</span>
                    </div>
                    {canWrite && commitment.status === "OPEN" && (
                      <Button type="button" variant="ghost" size="sm" onClick={() => setEditing(commitment)}>
                        <CheckCircle2 /> Close
                      </Button>
                    )}
                  </div>
                  {commitment.note && <p className="break-words whitespace-pre-line">{commitment.note}</p>}
                  <p className="text-xs text-muted-foreground">
                    Recorded by {commitment.createdBy.name} · {formatDateTimeWithYear(commitment.createdAt)}
                  </p>
                  {commitment.closedBy && commitment.closedAt && (
                    <div className="mt-1 grid gap-1 border-t pt-2">
                      {commitment.closeNote && <p className="break-words whitespace-pre-line">{commitment.closeNote}</p>}
                      <p className="text-xs text-muted-foreground">
                        Closed as {COMMITMENT_STATUS_LABEL[commitment.status].toLowerCase()} by {commitment.closedBy.name} · {formatDateTimeWithYear(commitment.closedAt)}
                      </p>
                    </div>
                  )}
                </li>
              ),
            )}
          </ul>
          {data.total > data.pageSize && <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={setPage} />}
        </>
      )}
    </section>
  );
}

function CommitmentForm({ row, onDone }: { row: CollectionRow; onDone: () => void }) {
  const record = useRecordCommitment(row.invoiceId);
  const [amountError, setAmountError] = useState<string | null>(null);

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const amountPaise = rupeeInputToPaise(String(data.get("amount") ?? ""));
    if (!amountPaise) {
      setAmountError("Enter the promised amount in rupees.");
      return;
    }
    setAmountError(null);
    record.mutate(
      { amountPaise, promisedOn: String(data.get("promisedOn") ?? ""), note: String(data.get("note") ?? "") || null },
      {
        onSuccess: () => {
          toast.success("Commitment recorded.");
          onDone();
        },
      },
    );
  };

  return (
    <Form error={record.error} onSubmit={onSubmit} aria-label="Record commitment" className="grid grid-cols-[minmax(0,1fr)] gap-3 rounded-xl border bg-muted/40 p-3">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Field id="amount" name="amountPaise" label="Promised amount (₹)" required error={amountError}>
          <Input id="amount" name="amount" inputMode="decimal" required autoFocus defaultValue={paiseToRupeeInput(row.outstandingPaise)} />
        </Field>
        <Field id="promisedOn" label="Promised by" required>
          <Input id="promisedOn" name="promisedOn" type="date" required min={todayInIndia()} max={shiftDay(todayInIndia(), COMMITMENT_MAX_DAYS_AHEAD)} defaultValue={todayInIndia()} />
        </Field>
      </div>
      <Field id="note" label="Note">
        <Textarea id="note" name="note" rows={2} maxLength={COLLECTION_NOTE_MAX} placeholder="Spoke to their accounts head; payment run is on Friday." />
      </Field>
      <FormErrorNote />
      <div className="flex justify-end gap-2">
        <Button type="button" variant="outline" size="sm" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" size="sm" disabled={record.isPending}>
          {record.isPending ? "Saving…" : "Record commitment"}
        </Button>
      </div>
    </Form>
  );
}

function CloseCommitmentForm({ invoiceId, commitment, onDone }: { invoiceId: string; commitment: Commitment; onDone: () => void }) {
  const close = useCloseCommitment(invoiceId);
  const [outcome, setOutcome] = useState<CommitmentOutcome>(commitment.missed ? "BROKEN" : "KEPT");

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const note = String(new FormData(event.currentTarget).get("note") ?? "");
    close.mutate(
      { id: commitment.id, body: { outcome, note: note || null } },
      {
        onSuccess: () => {
          toast.success("Commitment closed.");
          onDone();
        },
      },
    );
  };

  return (
    <Form error={close.error} onSubmit={onSubmit} aria-label="Close commitment" className="grid grid-cols-[minmax(0,1fr)] gap-3 rounded-xl border bg-muted/40 p-3">
      <p className="text-sm">
        {formatPaise(commitment.amountPaise)} promised by {formatBusinessDate(commitment.promisedOn)}.
      </p>
      <Field id="outcome" label="Outcome" required>
        <Select value={outcome} onValueChange={(v) => setOutcome(v as CommitmentOutcome)}>
          <SelectTrigger id="outcome" className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {COMMITMENT_OUTCOMES.map((o) => (
              <SelectItem key={o} value={o}>
                {COMMITMENT_STATUS_LABEL[o]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>
      <Field id="note" label="Note">
        <Textarea id="note" name="note" rows={2} maxLength={COLLECTION_NOTE_MAX} autoFocus />
      </Field>
      <FormErrorNote />
      <div className="flex justify-end gap-2">
        <Button type="button" variant="outline" size="sm" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" size="sm" disabled={close.isPending}>
          {close.isPending ? "Saving…" : "Close commitment"}
        </Button>
      </div>
    </Form>
  );
}

function Escalations({ row, canWrite, canResolve }: { row: CollectionRow; canWrite: boolean; canResolve: boolean }) {
  const [page, setPage] = useState(1);
  const [editing, setEditing] = useState<CollectionEscalation | "new" | null>(null);
  const { data, isPending, error } = useCollectionEscalations(row.invoiceId, page);
  useClampPage(data, setPage);

  return (
    <section aria-labelledby="follow-up-escalations" className="grid grid-cols-[minmax(0,1fr)] gap-3">
      <div className="flex items-center justify-between gap-2">
        <h3 id="follow-up-escalations" className="text-overline text-muted-foreground uppercase">
          Escalations
        </h3>
        {canWrite && row.standing === "OVERDUE" && !row.disputed && !row.escalation && editing !== "new" && (
          <Button type="button" variant="outline" size="sm" onClick={() => setEditing("new")}>
            <Siren /> Escalate
          </Button>
        )}
      </div>
      {editing === "new" && <EscalationNoteForm row={row} escalation={null} onDone={() => setEditing(null)} />}
      {error ? (
        <LoadError error={error} compact />
      ) : isPending ? (
        <Skeleton className="h-16" />
      ) : data.items.length === 0 ? (
        <p className="rounded-xl border border-dashed px-4 py-6 text-center text-sm text-muted-foreground">
          {canWrite ? "Not escalated. Escalate when the client keeps missing promises." : "Not escalated."}
        </p>
      ) : (
        <>
          <ul className="grid gap-2">
            {data.items.map((escalation) =>
              editing !== "new" && editing?.id === escalation.id ? (
                <li key={escalation.id}>
                  <EscalationNoteForm row={row} escalation={escalation} onDone={() => setEditing(null)} />
                </li>
              ) : (
                <li key={escalation.id} className="grid gap-1 rounded-xl border bg-card p-3 text-sm">
                  <div className="flex items-start justify-between gap-2">
                    <StatusBadge tone={escalation.status === "OPEN" ? "danger" : "success"}>{escalation.status === "OPEN" ? "Open" : "Resolved"}</StatusBadge>
                    {canResolve && escalation.status === "OPEN" && (
                      <Button type="button" variant="ghost" size="sm" onClick={() => setEditing(escalation)}>
                        <CheckCircle2 /> Resolve
                      </Button>
                    )}
                  </div>
                  <p className="break-words whitespace-pre-line">{escalation.note}</p>
                  <p className="text-xs text-muted-foreground">
                    Raised by {escalation.raisedBy.name} · {formatDateTimeWithYear(escalation.createdAt)}
                  </p>
                  {escalation.status === "RESOLVED" && escalation.resolvedBy && escalation.resolvedAt && (
                    <div className="mt-1 grid gap-1 border-t pt-2">
                      <p className="break-words whitespace-pre-line">{escalation.resolutionNote}</p>
                      <p className="text-xs text-muted-foreground">
                        Resolved by {escalation.resolvedBy.name} · {formatDateTimeWithYear(escalation.resolvedAt)}
                      </p>
                    </div>
                  )}
                </li>
              ),
            )}
          </ul>
          {data.total > data.pageSize && <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={setPage} />}
        </>
      )}
    </section>
  );
}

/** Raise (`escalation` null) or resolve an open escalation: one required note either way (D-178). */
function EscalationNoteForm({ row, escalation, onDone }: { row: CollectionRow; escalation: CollectionEscalation | null; onDone: () => void }) {
  const raise = useRaiseCollectionEscalation(row.invoiceId);
  const resolve = useResolveCollectionEscalation(row.invoiceId);
  const save = escalation ? resolve : raise;

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const note = String(new FormData(event.currentTarget).get("note") ?? "").trim();
    const done = (message: string) => ({
      onSuccess: () => {
        toast.success(message);
        onDone();
      },
    });
    if (escalation) resolve.mutate({ id: escalation.id, note }, done("Escalation resolved."));
    else raise.mutate(note, done("Escalation raised."));
  };

  return (
    <Form
      error={save.error}
      onSubmit={onSubmit}
      aria-label={escalation ? "Resolve escalation" : "Raise escalation"}
      className="grid grid-cols-[minmax(0,1fr)] gap-3 rounded-xl border bg-muted/40 p-3"
    >
      <Field id="note" label={escalation ? "Resolution note" : "Why this needs attention"} required>
        <Textarea
          id="note"
          name="note"
          required
          autoFocus
          maxLength={COLLECTION_NOTE_MAX}
          rows={3}
          placeholder={escalation ? "Spoke to their director; payment is released on Monday." : "Two promises broken in a row; needs a call from the Owner."}
        />
      </Field>
      <FormErrorNote />
      <div className="flex justify-end gap-2">
        <Button type="button" variant="outline" size="sm" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" size="sm" disabled={save.isPending}>
          {save.isPending ? "Saving…" : escalation ? "Resolve" : "Escalate"}
        </Button>
      </div>
    </Form>
  );
}
