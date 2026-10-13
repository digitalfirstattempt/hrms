"use client";

import { INVOICE_DUE_DAYS, MAX_INVOICE_LINES, GST_RATE_PERCENT } from "@fa/shared";
import { FileText } from "lucide-react";
import { useDeferredValue, useState } from "react";
import { toast } from "sonner";
import { Field } from "@/components/patterns/field";
import { Pager } from "@/components/patterns/pager";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Textarea } from "@/components/ui/textarea";
import { errorMessage } from "@/lib/api/errors";
import { formatBusinessDate, todayInKolkata } from "@/lib/dates";
import { formatPaise } from "@/lib/money";
import { cn } from "@/lib/utils";
import { invoiceCode } from "@/lib/codes";
import { useBillableJoinings, useRaiseInvoice, type BillableJoining, type Invoice } from "./queries";

const PAGE_SIZE = 8;

/**
 * "Raise invoice" (T-501, D-038): tick the joined candidates to bill (they all belong to one client, so
 * the first one ticked narrows the list to that client). The API picks the fee for each, adds 18% GST
 * and splits it; the sheet only adds up the fees. Opens the new invoice when it is raised.
 */
export function RaiseInvoiceSheet({
  open,
  onOpenChange,
  settingsMissing,
  onRaised,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** True when First Attempt's GSTIN is not set yet: the API would refuse, so say so first. */
  settingsMissing: boolean;
  onRaised: (invoice: Invoice) => void;
}) {
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent className="overflow-y-auto data-[side=right]:w-full data-[side=right]:sm:max-w-xl">
        <SheetHeader>
          <SheetTitle>Raise invoice</SheetTitle>
          <SheetDescription>
            Choose the joined candidates to bill. One invoice bills one client; the fee comes from the requirement, else the client.
          </SheetDescription>
        </SheetHeader>
        {open && <RaiseForm settingsMissing={settingsMissing} onDone={() => onOpenChange(false)} onRaised={onRaised} />}
      </SheetContent>
    </Sheet>
  );
}

function RaiseForm({ settingsMissing, onDone, onRaised }: { settingsMissing: boolean; onDone: () => void; onRaised: (invoice: Invoice) => void }) {
  const raise = useRaiseInvoice();
  const [text, setText] = useState("");
  const q = useDeferredValue(text.trim());
  const [page, setPage] = useState(1);
  /** The ticked joinings, kept across pages and searches. */
  const [picked, setPicked] = useState<Record<string, BillableJoining>>({});
  const pickedList = Object.values(picked);
  const client = pickedList[0]?.client;
  const { data, isPending, error } = useBillableJoinings({ q: q || undefined, clientId: client?.id, page, pageSize: PAGE_SIZE }, true);

  const subtotal = pickedList.reduce((sum, joining) => sum + (joining.feePaise ?? 0), 0);
  const full = pickedList.length >= MAX_INVOICE_LINES;

  const toggle = (joining: BillableJoining) => {
    setPage(1);
    setPicked((current) => {
      const next = { ...current };
      if (next[joining.joiningId]) delete next[joining.joiningId];
      else next[joining.joiningId] = joining;
      return next;
    });
  };

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!client) return;
    const form = new FormData(event.currentTarget);
    const value = (name: string) => String(form.get(name) ?? "").trim();
    raise.mutate(
      {
        clientId: client.id,
        joiningIds: pickedList.map((joining) => joining.joiningId),
        invoiceDate: value("invoiceDate") || null,
        dueDate: value("dueDate") || null,
        notes: value("notes") || null,
      },
      {
        onSuccess: (invoice) => {
          toast.success(`${invoiceCode(invoice.code)} raised for ${invoice.client.name}.`);
          onRaised(invoice);
          onDone();
        },
      },
    );
  };

  return (
    <form className="flex flex-1 flex-col" onSubmit={onSubmit}>
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4 px-4">
        {settingsMissing && (
          <p role="alert" className="rounded-md bg-warning-soft px-3 py-2 text-sm text-warning">
            First Attempt&apos;s GSTIN and state are not set yet. The Owner sets them under Company GST before an invoice can be raised.
          </p>
        )}
        <section aria-labelledby="billable-heading" className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-2">
          <div className="flex items-center justify-between gap-2">
            <h3 id="billable-heading" className="text-overline uppercase text-muted-foreground">
              Ready to invoice
            </h3>
            {client && (
              <Button type="button" variant="ghost" size="sm" onClick={() => { setPicked({}); setPage(1); }}>
                Clear selection
              </Button>
            )}
          </div>
          <Input
            type="search"
            value={text}
            onChange={(event) => {
              setText(event.target.value);
              setPage(1);
            }}
            placeholder={client ? `Search ${client.name}` : "Search candidate, job or client"}
            aria-label="Search joinings to bill"
            autoComplete="off"
          />
          {client && (
            <p className="text-xs text-muted-foreground">
              Showing {client.name} only. Clear the selection to bill another client.
            </p>
          )}
          {error ? (
            <p role="alert" className="text-xs text-danger">
              {errorMessage(error)}
            </p>
          ) : isPending ? (
            <p className="text-xs text-muted-foreground">Loading…</p>
          ) : data.items.length === 0 ? (
            <p className="rounded-md border border-dashed px-3 py-4 text-sm text-muted-foreground">
              Nothing to invoice{q ? " for this search" : ""}. A candidate appears here once they are marked Joined and the client&apos;s billing days have passed.
            </p>
          ) : (
            <>
              <ul className="grid grid-cols-[minmax(0,1fr)] gap-1.5" aria-label="Joinings ready to invoice">
                {data.items.map((joining) => {
                  const checked = Boolean(picked[joining.joiningId]);
                  const blocked = joining.blockedReason !== null;
                  const disabled = blocked || (!checked && full);
                  return (
                    <li key={joining.joiningId}>
                      <label
                        className={cn(
                          "flex min-w-0 items-start gap-3 rounded-md border px-3 py-2 text-sm",
                          checked ? "border-primary bg-primary-soft" : disabled ? "opacity-60" : "cursor-pointer hover:bg-muted",
                        )}
                      >
                        <input
                          type="checkbox"
                          className="mt-1 size-4 shrink-0 accent-primary"
                          checked={checked}
                          disabled={disabled}
                          onChange={() => toggle(joining)}
                        />
                        <span className="min-w-0 flex-1">
                          <span className="block truncate font-medium">{joining.candidate.name}</span>
                          <span className="block truncate text-xs text-muted-foreground">
                            {joining.requirement.title} · {joining.client.name}
                          </span>
                          <span className="block text-xs text-muted-foreground">
                            Joined {formatBusinessDate(joining.joiningDate)}
                            {joining.client.billingDays ? `, billable from ${formatBusinessDate(joining.billableFrom)}` : ""}
                          </span>
                          {blocked && <span className="block text-xs text-danger">{joining.blockedReason}</span>}
                        </span>
                        {joining.feePaise !== null && <span className="tabular shrink-0 font-medium">{formatPaise(joining.feePaise)}</span>}
                      </label>
                    </li>
                  );
                })}
              </ul>
              <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={setPage} />
            </>
          )}
        </section>

        <div className="grid grid-cols-[minmax(0,1fr)] gap-4 sm:grid-cols-2">
          <Field id="invoiceDate" label="Invoice date">
            <Input id="invoiceDate" name="invoiceDate" type="date" defaultValue={todayInKolkata()} max={todayInKolkata()} />
          </Field>
          <Field id="dueDate" label="Due date">
            <Input id="dueDate" name="dueDate" type="date" />
          </Field>
        </div>
        <p className="-mt-2 text-xs text-muted-foreground">Leave the due date empty for {INVOICE_DUE_DAYS} days after the invoice date.</p>
        <Field id="notes" label="Notes on the invoice">
          <Textarea id="notes" name="notes" maxLength={1000} placeholder="Payment details, purchase order number" />
        </Field>

        <div className="rounded-md bg-muted px-3 py-2 text-sm">
          <div className="flex items-baseline justify-between gap-2">
            <span className="text-muted-foreground">
              {pickedList.length} {pickedList.length === 1 ? "joining" : "joinings"} chosen · subtotal
            </span>
            <span className="tabular font-semibold">{formatPaise(subtotal)}</span>
          </div>
          <p className="mt-1 text-xs text-muted-foreground">
            {GST_RATE_PERCENT}% GST is added when you raise it: CGST + SGST in the same state as First Attempt, IGST otherwise.
          </p>
        </div>
        {raise.isError && (
          <p role="alert" className="rounded-md bg-danger-soft px-3 py-2 text-sm text-danger">
            {errorMessage(raise.error)}
          </p>
        )}
      </div>
      <SheetFooter className="sm:flex-row sm:justify-end">
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" disabled={raise.isPending || pickedList.length === 0 || settingsMissing}>
          <FileText /> {raise.isPending ? "Raising…" : "Raise invoice"}
        </Button>
      </SheetFooter>
    </form>
  );
}
