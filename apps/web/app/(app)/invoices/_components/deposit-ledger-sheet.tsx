"use client";

import { useState } from "react";
import {
  DEPOSIT_ENTRY_KIND_LABEL,
  DEPOSIT_KIND_LABEL,
  DEPOSIT_NOTE_MAX,
  DEPOSIT_RECORDABLE_KINDS,
  DEPOSIT_REFERENCE_MAX,
  DEPOSIT_REMAINING_ACTIONS,
  DEPOSIT_STATUS_LABEL,
  PAYMENT_METHODS,
  PAYMENT_METHOD_LABEL,
  canWriteDeposits,
  type DepositEntryKind,
  type DepositRecordableKind,
  type DepositRemainingAction,
  type PaymentMethod,
} from "@fa/shared";
import { toast } from "sonner";
import { Field } from "@/components/patterns/field";
import { Form, FormErrorNote } from "@/components/patterns/form";
import { LoadError } from "@/components/patterns/load-error";
import { Pager } from "@/components/patterns/pager";
import { StatusBadge } from "@/components/patterns/status-badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { formatBusinessDate, formatDateTimeWithYear, todayInIndia } from "@/lib/datetime";
import { formatPaise, rupeeInputToPaise } from "@/lib/money";
import { useCurrentUser } from "@/lib/session";
import { useCloseDeposit, useDepositEntries, useInvoices, useRecordDepositEntry, useReverseDepositEntry, type Deposit, type DepositEntry } from "./queries";

const NONE = "none";

const ENTRY_TONE: Record<DepositEntryKind, "success" | "warning" | "neutral" | "danger" | "info"> = {
  RECEIVED: "success",
  OFFSET: "info",
  REFUND: "warning",
  FORFEIT: "danger",
  REVERSAL: "neutral",
};

/**
 * One deposit's ledger (T-907, D-313): the balance after every row, a form to record what happened, Reverse on a row and
 * Close. The API sums every balance and decides what is allowed; the buttons only follow the role and the deposit's status.
 */
export function DepositLedgerSheet({ deposit, onOpenChange }: { deposit: Deposit | null; onOpenChange: (open: boolean) => void }) {
  return (
    <Sheet open={deposit !== null} onOpenChange={onOpenChange}>
      <SheetContent className="overflow-y-auto data-[side=right]:w-full data-[side=right]:sm:max-w-lg">{deposit && <Ledger key={deposit.id} deposit={deposit} />}</SheetContent>
    </Sheet>
  );
}

function Ledger({ deposit }: { deposit: Deposit }) {
  const me = useCurrentUser();
  const [page, setPage] = useState(1);
  const [recording, setRecording] = useState(false);
  const [closing, setClosing] = useState(false);
  const [reversing, setReversing] = useState<DepositEntry | null>(null);
  const { data, isPending, error } = useDepositEntries(deposit.id, page);
  const mayWrite = canWriteDeposits(me.role) && deposit.status === "OPEN";

  return (
    <>
      <SheetHeader>
        <SheetTitle>{deposit.clientName}</SheetTitle>
        <SheetDescription>
          {DEPOSIT_KIND_LABEL[deposit.kind]} · {deposit.title}
          {deposit.agreementTitle ? ` · ${deposit.agreementTitle}` : ""}
        </SheetDescription>
      </SheetHeader>
      <div className="grid gap-4 px-4 pb-4">
        <div className="flex items-center justify-between gap-2 rounded-xl border bg-muted/40 p-3">
          <div>
            <p className="text-xs text-muted-foreground">Held now</p>
            <p className="text-xl font-semibold tabular">{formatPaise(deposit.balancePaise)}</p>
          </div>
          <StatusBadge tone={deposit.status === "OPEN" ? "success" : "neutral"}>{DEPOSIT_STATUS_LABEL[deposit.status]}</StatusBadge>
        </div>
        {deposit.closedBy && deposit.closedAt && (
          <p className="text-xs text-muted-foreground">
            Closed by {deposit.closedBy.name} · {formatDateTimeWithYear(deposit.closedAt)}
          </p>
        )}

        {mayWrite && !recording && (
          <div className="flex flex-wrap gap-2">
            <Button type="button" onClick={() => setRecording(true)}>
              Record entry
            </Button>
            <Button type="button" variant="outline" onClick={() => setClosing(true)}>
              Close deposit
            </Button>
          </div>
        )}
        {mayWrite && recording && <RecordForm deposit={deposit} onDone={() => setRecording(false)} />}

        <h3 className="text-sm font-semibold">Ledger</h3>
        {error ? (
          <LoadError error={error} />
        ) : isPending ? (
          <div className="grid gap-2">
            {[0, 1, 2].map((i) => (
              <Skeleton key={i} className="h-14" />
            ))}
          </div>
        ) : (
          <>
            <ul className="grid gap-2" aria-label="Ledger entries">
              {data.items.map((entry) => (
                <li key={entry.id} className="grid gap-1 rounded-md border p-3 text-sm">
                  <div className="flex items-center justify-between gap-2">
                    <StatusBadge tone={ENTRY_TONE[entry.kind]}>{DEPOSIT_ENTRY_KIND_LABEL[entry.kind]}</StatusBadge>
                    <span className={entry.deltaPaise < 0 ? "font-medium tabular text-danger" : "font-medium tabular text-success"}>
                      {entry.deltaPaise < 0 ? "−" : "+"}
                      {formatPaise(entry.amountPaise)}
                    </span>
                  </div>
                  <p className="text-xs text-muted-foreground">
                    {formatBusinessDate(entry.occurredOn)} · {entry.createdBy.name} · balance {formatPaise(entry.balanceAfterPaise)}
                  </p>
                  {entry.invoiceNumber && <p className="font-mono text-xs text-muted-foreground">{entry.invoiceNumber}</p>}
                  {(entry.method || entry.reference) && (
                    <p className="text-xs text-muted-foreground">{[entry.method && PAYMENT_METHOD_LABEL[entry.method], entry.reference].filter(Boolean).join(" · ")}</p>
                  )}
                  {entry.note && <p className="text-xs break-words whitespace-pre-line text-muted-foreground">{entry.note}</p>}
                  {entry.reversed && <p className="text-xs text-muted-foreground">Reversed.</p>}
                  {mayWrite && entry.kind !== "REVERSAL" && !entry.reversed && (
                    <div>
                      <Button type="button" size="sm" variant="ghost" onClick={() => setReversing(entry)} aria-label={`Reverse ${DEPOSIT_ENTRY_KIND_LABEL[entry.kind].toLowerCase()} of ${formatPaise(entry.amountPaise)}`}>
                        Reverse
                      </Button>
                    </div>
                  )}
                </li>
              ))}
            </ul>
            <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={setPage} />
          </>
        )}
      </div>
      <Dialog open={reversing !== null} onOpenChange={(open) => !open && setReversing(null)}>
        <DialogContent>{reversing && <ReverseForm deposit={deposit} entry={reversing} onDone={() => setReversing(null)} />}</DialogContent>
      </Dialog>
      <Dialog open={closing} onOpenChange={setClosing}>
        <DialogContent>{closing && <CloseForm deposit={deposit} onDone={() => setClosing(false)} />}</DialogContent>
      </Dialog>
    </>
  );
}

function RecordForm({ deposit, onDone }: { deposit: Deposit; onDone: () => void }) {
  const record = useRecordDepositEntry();
  const [kind, setKind] = useState<DepositRecordableKind>("RECEIVED");
  const [method, setMethod] = useState<PaymentMethod | typeof NONE>(NONE);
  const [invoiceId, setInvoiceId] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [amountError, setAmountError] = useState<string | null>(null);
  const term = search.trim();
  const invoices = useInvoices({ clientId: deposit.clientId, outstanding: true, q: term || undefined, page: 1, pageSize: 5 });

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const amountPaise = rupeeInputToPaise(String(data.get("amount") ?? ""));
    if (!amountPaise) {
      setAmountError("Enter the amount in rupees.");
      return;
    }
    setAmountError(null);
    record.mutate(
      {
        id: deposit.id,
        body: {
          kind,
          amountPaise,
          occurredOn: String(data.get("occurredOn") ?? ""),
          invoiceId: kind === "OFFSET" ? invoiceId : null,
          method: method === NONE ? null : method,
          reference: String(data.get("reference") ?? "") || null,
          note: String(data.get("note") ?? "") || null,
        },
      },
      {
        onSuccess: () => {
          toast.success("Entry recorded.");
          onDone();
        },
      },
    );
  };

  return (
    <Form error={record.error} onSubmit={onSubmit} aria-label="Record entry" className="grid grid-cols-[minmax(0,1fr)] gap-3 rounded-xl border p-3">
      <Field id="entryKind" label="What happened" required>
        <Select value={kind} onValueChange={(v) => setKind(v as DepositRecordableKind)}>
          <SelectTrigger id="entryKind" aria-label="What happened">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {DEPOSIT_RECORDABLE_KINDS.map((k) => (
              <SelectItem key={k} value={k}>
                {DEPOSIT_ENTRY_KIND_LABEL[k]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>
      {kind === "OFFSET" && (
        <Field id="invoice-search" label="Invoice to settle" required>
          <Input id="invoice-search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Invoice number (this client's unpaid invoices)" autoComplete="off" />
          <ul className="mt-1 grid gap-1" aria-label="Unpaid invoices">
            {invoices.isPending ? (
              <Skeleton className="h-10" />
            ) : (invoices.data?.items ?? []).length === 0 ? (
              <li className="text-sm text-muted-foreground">This client has no unpaid invoice.</li>
            ) : (
              (invoices.data?.items ?? []).map((invoice) => (
                <li key={invoice.id}>
                  <button
                    type="button"
                    aria-pressed={invoiceId === invoice.id}
                    className="flex w-full items-center justify-between gap-2 rounded-lg border px-3 py-2 text-left text-sm hover:bg-muted aria-pressed:border-primary aria-pressed:bg-primary-soft"
                    onClick={() => setInvoiceId(invoice.id)}
                  >
                    <span className="font-mono text-xs">{invoice.number}</span>
                    <span className="tabular">owes {formatPaise(invoice.outstandingPaise)}</span>
                  </button>
                </li>
              ))
            )}
          </ul>
        </Field>
      )}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Field id="entryAmount" name="amountPaise" label="Amount (₹)" required error={amountError}>
          <Input id="entryAmount" name="amount" inputMode="decimal" required />
        </Field>
        <Field id="occurredOn" label="Date" required>
          <Input id="occurredOn" name="occurredOn" type="date" required max={todayInIndia()} defaultValue={todayInIndia()} />
        </Field>
      </div>
      {(kind === "RECEIVED" || kind === "REFUND") && (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field id="entryMethod" label="Paid by">
            <Select value={method} onValueChange={(v) => setMethod(v as PaymentMethod | typeof NONE)}>
              <SelectTrigger id="entryMethod" aria-label="Paid by">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={NONE}>Not stated</SelectItem>
                {PAYMENT_METHODS.map((m) => (
                  <SelectItem key={m} value={m}>
                    {PAYMENT_METHOD_LABEL[m]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          <Field id="reference" label="Reference">
            <Input id="reference" name="reference" maxLength={DEPOSIT_REFERENCE_MAX} />
          </Field>
        </div>
      )}
      <Field id="entryNote" name="note" label="Note">
        <Textarea id="entryNote" name="note" rows={2} maxLength={DEPOSIT_NOTE_MAX} />
      </Field>
      <FormErrorNote />
      <div className="flex justify-end gap-2">
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" disabled={record.isPending || (kind === "OFFSET" && !invoiceId)}>
          {record.isPending ? "Saving…" : "Record"}
        </Button>
      </div>
    </Form>
  );
}

function ReverseForm({ deposit, entry, onDone }: { deposit: Deposit; entry: DepositEntry; onDone: () => void }) {
  const reverse = useReverseDepositEntry();
  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const reason = String(new FormData(event.currentTarget).get("reason") ?? "");
    reverse.mutate(
      { id: deposit.id, entryId: entry.id, reason },
      {
        onSuccess: () => {
          toast.success("Entry reversed.");
          onDone();
        },
      },
    );
  };
  return (
    <>
      <DialogHeader>
        <DialogTitle>Reverse this entry?</DialogTitle>
        <DialogDescription>
          {DEPOSIT_ENTRY_KIND_LABEL[entry.kind]} of {formatPaise(entry.amountPaise)} on {formatBusinessDate(entry.occurredOn)} stays in the ledger; a reversal row undoes it.
          {entry.kind === "OFFSET" ? ` ${entry.invoiceNumber ?? "The invoice"} owes that amount again.` : ""}
        </DialogDescription>
      </DialogHeader>
      <Form error={reverse.error} onSubmit={onSubmit} aria-label="Reverse entry" className="grid grid-cols-[minmax(0,1fr)] gap-3">
        <Field id="reason" label="Reason" required>
          <Textarea id="reason" name="reason" rows={3} required maxLength={DEPOSIT_NOTE_MAX} autoFocus />
        </Field>
        <FormErrorNote />
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onDone}>
            Cancel
          </Button>
          <Button type="submit" variant="destructive" disabled={reverse.isPending}>
            {reverse.isPending ? "Saving…" : "Reverse"}
          </Button>
        </DialogFooter>
      </Form>
    </>
  );
}

function CloseForm({ deposit, onDone }: { deposit: Deposit; onDone: () => void }) {
  const close = useCloseDeposit();
  const [remaining, setRemaining] = useState<DepositRemainingAction>("REFUND");
  const left = deposit.balancePaise > 0;
  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const note = String(new FormData(event.currentTarget).get("note") ?? "");
    close.mutate(
      { id: deposit.id, body: { remaining: left ? remaining : null, note: note || null } },
      {
        onSuccess: () => {
          toast.success("Deposit closed.");
          onDone();
        },
      },
    );
  };
  return (
    <>
      <DialogHeader>
        <DialogTitle>Close this deposit?</DialogTitle>
        <DialogDescription>
          {left ? `${formatPaise(deposit.balancePaise)} is still held. Choose what happens to it. A closed deposit takes no more entries.` : "Nothing is held. A closed deposit takes no more entries."}
        </DialogDescription>
      </DialogHeader>
      <Form error={close.error} onSubmit={onSubmit} aria-label="Close deposit" className="grid grid-cols-[minmax(0,1fr)] gap-3">
        {left && (
          <Field id="remaining" label="What happens to the balance" required>
            <Select value={remaining} onValueChange={(v) => setRemaining(v as DepositRemainingAction)}>
              <SelectTrigger id="remaining" aria-label="What happens to the balance">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {DEPOSIT_REMAINING_ACTIONS.map((a) => (
                  <SelectItem key={a} value={a}>
                    {a === "REFUND" ? "Refund to the client" : "Forfeit (we keep it)"}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
        )}
        <Field id="closeNote" name="note" label="Note">
          <Textarea id="closeNote" name="note" rows={2} maxLength={DEPOSIT_NOTE_MAX} />
        </Field>
        <FormErrorNote />
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onDone}>
            Cancel
          </Button>
          <Button type="submit" disabled={close.isPending}>
            {close.isPending ? "Saving…" : "Close deposit"}
          </Button>
        </DialogFooter>
      </Form>
    </>
  );
}
