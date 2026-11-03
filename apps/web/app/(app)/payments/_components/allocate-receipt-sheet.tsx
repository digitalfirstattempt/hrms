"use client";

import { useState } from "react";
import { toast } from "sonner";
import { ErrorNote } from "@/components/patterns/error-note";
import { Form, FormErrorNote } from "@/components/patterns/form";
import { InvoiceStandingBadge } from "@/components/patterns/invoice-standing-badge";
import { LoadError } from "@/components/patterns/load-error";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { receiptCode } from "@/lib/codes";
import { formatBusinessDate } from "@/lib/datetime";
import { formatPaise, paiseToRupeeInput, rupeeInputToPaise } from "@/lib/money";
import { useAllocateReceipt, useClientOwingInvoices, type AllocationItem, type OwingInvoice, type Receipt } from "./queries";

type Row = { cash: string; tds: string };

/**
 * "Allocate" (T-859, F-126, D-243): split a receipt's unallocated balance across the client's invoices that
 * still owe money. Each invoice takes cash and, if the client withheld tax, TDS; the API refuses cash over the
 * balance and cash plus TDS over what the invoice owes, so the form only checks the numbers are valid and
 * shows what is left. "Fill oldest first" suggests an allocation.
 */
export function AllocateReceiptSheet({ receipt, onOpenChange }: { receipt: Receipt | null; onOpenChange: (open: boolean) => void }) {
  return (
    <Sheet open={receipt !== null} onOpenChange={onOpenChange}>
      <SheetContent className="overflow-y-auto data-[side=right]:w-full data-[side=right]:sm:max-w-xl">
        <SheetHeader>
          <SheetTitle>Allocate {receipt ? receiptCode(receipt.code) : "receipt"}</SheetTitle>
          <SheetDescription>
            {receipt ? `${formatPaise(receipt.unallocatedPaise)} of ${formatPaise(receipt.amountPaise)} from ${receipt.client.name} is not allocated yet.` : ""}
          </SheetDescription>
        </SheetHeader>
        {receipt && <AllocateForm key={receipt.id} receipt={receipt} onDone={() => onOpenChange(false)} />}
      </SheetContent>
    </Sheet>
  );
}

function AllocateForm({ receipt, onDone }: { receipt: Receipt; onDone: () => void }) {
  const invoices = useClientOwingInvoices(receipt.client.id);
  const allocate = useAllocateReceipt();
  const [rows, setRows] = useState<Record<string, Row>>({});
  const [formError, setFormError] = useState<string | null>(null);

  const rowOf = (id: string): Row => rows[id] ?? { cash: "", tds: "" };
  const setRow = (id: string, patch: Partial<Row>) => setRows((prev) => ({ ...prev, [id]: { ...rowOf(id), ...patch } }));
  const cashOf = (id: string) => rupeeInputToPaise(rowOf(id).cash);
  const tdsOf = (id: string) => rupeeInputToPaise(rowOf(id).tds);

  const items = invoices.data?.items ?? [];
  const allocated = items.reduce((sum, invoice) => sum + (cashOf(invoice.id) ?? 0), 0);
  const left = receipt.unallocatedPaise - allocated;

  const fillOldest = () => {
    let remaining = receipt.unallocatedPaise;
    const next: Record<string, Row> = {};
    for (const invoice of [...items].sort((a, b) => a.dueDate.localeCompare(b.dueDate))) {
      const cash = Math.min(remaining, invoice.outstandingPaise);
      remaining -= cash;
      if (cash > 0) next[invoice.id] = { cash: paiseToRupeeInput(cash), tds: "" };
    }
    setRows(next);
    setFormError(null);
  };

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const allocations: AllocationItem[] = [];
    for (const invoice of items) {
      const cash = cashOf(invoice.id);
      const tds = tdsOf(invoice.id);
      if (cash === undefined || tds === undefined) {
        setFormError(`Enter the amounts for ${invoice.number} in rupees, like 5000 or 5000.50.`);
        return;
      }
      if (!cash) {
        if (tds) {
          setFormError(`Enter the cash for ${invoice.number}, or clear its TDS.`);
          return;
        }
        continue;
      }
      if (cash + (tds ?? 0) > invoice.outstandingPaise) {
        setFormError(`${invoice.number} owes ${formatPaise(invoice.outstandingPaise)}. Cash and TDS together can be at most that.`);
        return;
      }
      allocations.push({ invoiceId: invoice.id, amountPaise: cash, tdsPaise: tds ?? 0 });
    }
    if (allocations.length === 0) {
      setFormError("Enter an amount for at least one invoice.");
      return;
    }
    if (left < 0) {
      setFormError(`That is ${formatPaise(-left)} more than is left on ${receiptCode(receipt.code)}.`);
      return;
    }
    setFormError(null);
    allocate.mutate(
      { id: receipt.id, allocations },
      {
        onSuccess: (updated) => {
          toast.success(`${formatPaise(updated.allocatedPaise - receipt.allocatedPaise)} allocated. ${formatPaise(updated.unallocatedPaise)} left on ${receiptCode(updated.code)}.`);
          onDone();
        },
      },
    );
  };

  return (
    <Form error={allocate.error} className="flex flex-1 flex-col" onSubmit={onSubmit}>
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4 px-4">
        {invoices.error ? (
          <LoadError error={invoices.error} />
        ) : invoices.isPending ? (
          <Skeleton className="h-32" />
        ) : items.length === 0 ? (
          <p className="text-sm text-muted-foreground">{receipt.client.name} has no invoice that owes money, so there is nothing to allocate to.</p>
        ) : (
          <>
            <div className="flex items-center justify-between gap-3">
              <p className={left < 0 ? "text-sm font-medium text-danger" : "text-sm text-muted-foreground"} aria-live="polite">
                Left to allocate: <span className="tabular font-medium">{formatPaise(left)}</span>
              </p>
              <Button type="button" variant="outline" size="sm" onClick={fillOldest}>
                Fill oldest first
              </Button>
            </div>
            <ul className="grid grid-cols-[minmax(0,1fr)] gap-3" aria-label="Invoices that owe money">
              {items.map((invoice) => (
                <InvoiceRow key={invoice.id} invoice={invoice} row={rowOf(invoice.id)} onChange={(patch) => setRow(invoice.id, patch)} />
              ))}
            </ul>
            {invoices.data && invoices.data.total > items.length && (
              <p className="text-xs text-muted-foreground">Showing the first {items.length} of {invoices.data.total} invoices. Allocate these, then open Allocate again for the rest.</p>
            )}
          </>
        )}
        {formError && (
          <ErrorNote variant="plain" size="xs">
            {formError}
          </ErrorNote>
        )}
        <FormErrorNote />
      </div>
      <SheetFooter className="sm:flex-row sm:justify-end">
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" disabled={allocate.isPending || items.length === 0}>
          {allocate.isPending ? "Allocating…" : "Allocate"}
        </Button>
      </SheetFooter>
    </Form>
  );
}

function InvoiceRow({ invoice, row, onChange }: { invoice: OwingInvoice; row: Row; onChange: (patch: Partial<Row>) => void }) {
  return (
    <li className="grid min-w-0 gap-2 rounded-lg border p-3">
      <div className="flex min-w-0 items-start justify-between gap-2">
        <span className="min-w-0 text-sm">
          <span className="block font-mono font-medium">{invoice.number}</span>
          <span className="block text-xs text-muted-foreground">
            Due {formatBusinessDate(invoice.dueDate)} · {formatPaise(invoice.outstandingPaise)} outstanding
          </span>
        </span>
        <InvoiceStandingBadge standing={invoice.standing} />
      </div>
      <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)] gap-2">
        <Input
          aria-label={`Cash for ${invoice.number} (₹)`}
          inputMode="decimal"
          placeholder="Cash (₹)"
          autoComplete="off"
          className="tabular"
          value={row.cash}
          onChange={(event) => onChange({ cash: event.target.value })}
        />
        <Input
          aria-label={`TDS for ${invoice.number} (₹)`}
          inputMode="decimal"
          placeholder="TDS (₹)"
          autoComplete="off"
          className="tabular"
          value={row.tds}
          onChange={(event) => onChange({ tds: event.target.value })}
        />
      </div>
    </li>
  );
}
