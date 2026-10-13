"use client";

import { PAYMENT_METHODS, PAYMENT_METHOD_LABEL, type PaymentMethod } from "@fa/shared";
import { useDeferredValue, useState } from "react";
import { toast } from "sonner";
import { Field, invalidProps } from "@/components/patterns/field";
import { Form, FormErrorNote } from "@/components/patterns/form";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Textarea } from "@/components/ui/textarea";
import { errorMessage } from "@/lib/api/errors";
import { invoiceCode } from "@/lib/codes";
import { todayInIndia } from "@/lib/datetime";
import { formatPaise, paiseToRupeeInput, rupeeInputToPaise } from "@/lib/money";
import { cn } from "@/lib/utils";
import { InvoiceStandingBadge } from "@/components/patterns/invoice-standing-badge";
import { ErrorNote } from "@/components/patterns/error-note";
import { useOwingInvoices, useRecordPayment, type OwingInvoice } from "./queries";

/** What the form needs to know about the invoice being paid. */
export type PayableInvoice = { id: string; code: number; client: { name: string }; outstandingPaise: number };

const PICKER_SIZE = 6;

/**
 * "Record payment" (T-502, D-039): pick an invoice that still owes money, then the cash received, any TDS the
 * client withheld, the date and how it was paid. The amount starts as the whole outstanding balance. The API
 * refuses more than is due (cash and TDS together), so the form only checks that the numbers are valid.
 */
export function RecordPaymentSheet({
  open,
  onOpenChange,
  invoice,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** An invoice to start with (from the Outstanding tab or the invoice's own sheet). */
  invoice?: PayableInvoice | null;
}) {
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent className="overflow-y-auto data-[side=right]:w-full data-[side=right]:sm:max-w-lg">
        <SheetHeader>
          <SheetTitle>Record payment</SheetTitle>
          <SheetDescription>Money a client paid against an invoice. A part payment is fine; the rest stays outstanding.</SheetDescription>
        </SheetHeader>
        {open && <RecordForm initial={invoice ?? null} onDone={() => onOpenChange(false)} />}
      </SheetContent>
    </Sheet>
  );
}

function RecordForm({ initial, onDone }: { initial: PayableInvoice | null; onDone: () => void }) {
  const record = useRecordPayment();
  const [invoice, setInvoice] = useState<PayableInvoice | null>(initial);
  const [method, setMethod] = useState<PaymentMethod>("BANK_TRANSFER");
  const [invoiceError, setInvoiceError] = useState<string | null>(null);
  const [amountError, setAmountError] = useState<string | null>(null);
  const [tdsError, setTdsError] = useState<string | null>(null);

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const text = (name: string) => String(form.get(name) ?? "").trim();
    const amountPaise = rupeeInputToPaise(text("amount"));
    const tdsPaise = rupeeInputToPaise(text("tds"));
    const badAmount = !amountPaise;
    const badTds = tdsPaise === undefined;
    setInvoiceError(invoice ? null : "Choose the invoice that was paid.");
    setAmountError(badAmount ? "Enter the amount received in rupees, like 5000 or 5000.50." : null);
    setTdsError(badTds ? "Enter the TDS in rupees, or leave it empty." : null);
    if (!invoice || badAmount || badTds) return;
    record.mutate(
      {
        invoiceId: invoice.id,
        amountPaise,
        tdsPaise: tdsPaise ?? 0,
        receivedOn: text("receivedOn"),
        method,
        reference: text("reference") || null,
        notes: text("notes") || null,
      },
      {
        onSuccess: (payment) => {
          toast.success(`${formatPaise(payment.amountPaise)} recorded. ${formatPaise(payment.invoice.outstandingPaise)} still due on ${invoiceCode(payment.invoice.code)}.`);
          onDone();
        },
      },
    );
  };

  return (
    <Form error={record.error} className="flex flex-1 flex-col" onSubmit={onSubmit}>
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4 px-4">
        <Field id="invoice-search" name="invoiceId" label="Invoice" required error={invoiceError}>
          {invoice ? (
            <div className="flex min-w-0 items-center justify-between gap-3 rounded-md border bg-primary-soft px-3 py-2 text-sm">
              <span className="min-w-0">
                <span className="block truncate font-medium">{invoice.client.name}</span>
                <span className="block text-xs text-muted-foreground">
                  <span className="font-mono">{invoiceCode(invoice.code)}</span> · {formatPaise(invoice.outstandingPaise)} outstanding
                </span>
              </span>
              <Button type="button" variant="ghost" size="sm" onClick={() => setInvoice(null)}>
                Change
              </Button>
            </div>
          ) : (
            <InvoicePicker error={invoiceError} onPick={(picked) => { setInvoice(picked); setInvoiceError(null); }} />
          )}
        </Field>

        <div className="grid grid-cols-[minmax(0,1fr)] gap-4 sm:grid-cols-2">
          <Field id="amount" name="amountPaise" label="Amount received (₹)" required error={amountError}>
            <Input
              key={invoice?.id ?? "none"}
              id="amount"
              name="amount"
              inputMode="decimal"
              defaultValue={invoice ? paiseToRupeeInput(invoice.outstandingPaise) : ""}
              placeholder="5000.50"
              autoComplete="off"
              className="tabular"
              {...invalidProps("amount", amountError)}
            />
          </Field>
          <Field id="tds" name="tdsPaise" label="TDS withheld (₹)" error={tdsError}>
            <Input id="tds" name="tds" inputMode="decimal" placeholder="0" autoComplete="off" className="tabular" {...invalidProps("tds", tdsError)} />
          </Field>
        </div>
        <p className="-mt-2 text-xs text-muted-foreground">TDS is tax the client paid to the tax office for you. It settles the invoice but was not received. Cash and TDS together can&apos;t pass what is outstanding.</p>

        <div className="grid grid-cols-[minmax(0,1fr)] gap-4 sm:grid-cols-2">
          <Field id="receivedOn" label="Date received" required>
            <Input id="receivedOn" name="receivedOn" type="date" required defaultValue={todayInIndia()} max={todayInIndia()} />
          </Field>
          <Field id="method" label="Paid by" required>
            <Select value={method} onValueChange={(v) => setMethod(PAYMENT_METHODS.find((m) => m === v) ?? "BANK_TRANSFER")}>
              <SelectTrigger id="method" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {PAYMENT_METHODS.map((m) => (
                  <SelectItem key={m} value={m}>
                    {PAYMENT_METHOD_LABEL[m]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
        </div>
        <Field id="reference" label="Reference">
          <Input id="reference" name="reference" maxLength={100} placeholder="Cheque number or UTR" autoComplete="off" />
        </Field>
        <Field id="notes" label="Notes">
          <Textarea id="notes" name="notes" maxLength={1000} />
        </Field>
        <FormErrorNote />
      </div>
      <SheetFooter className="sm:flex-row sm:justify-end">
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" disabled={record.isPending}>
          {record.isPending ? "Saving…" : "Record payment"}
        </Button>
      </SheetFooter>
    </Form>
  );
}

/** Search-and-pick one invoice that still owes money (`GET /invoices?outstanding=true&q=`). */
function InvoicePicker({ error: fieldError, onPick }: { error: string | null; onPick: (invoice: OwingInvoice) => void }) {
  const [text, setText] = useState("");
  const q = useDeferredValue(text.trim());
  const { data, isPending, error } = useOwingInvoices({ q: q || undefined, page: 1, pageSize: PICKER_SIZE });
  return (
    <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-2">
      <Input
        id="invoice-search"
        type="search"
        value={text}
        onChange={(event) => setText(event.target.value)}
        placeholder="Search invoice, client or candidate"
        autoComplete="off"
        {...invalidProps("invoice-search", fieldError)}
      />
      {error ? (
        <ErrorNote variant="plain" size="xs">
          {errorMessage(error)}
        </ErrorNote>
      ) : isPending ? (
        <p className="text-xs text-muted-foreground">Loading…</p>
      ) : data.items.length === 0 ? (
        <p className="text-xs text-muted-foreground">No invoice owes money{q ? " for this search" : ""}.</p>
      ) : (
        <ul className="grid grid-cols-[minmax(0,1fr)] gap-1" aria-label="Invoices that owe money">
          {data.items.map((item) => (
            <li key={item.id}>
              <button
                type="button"
                onClick={() => onPick(item)}
                className={cn("flex w-full min-w-0 items-center justify-between gap-2 rounded-md border px-3 py-2 text-left text-sm outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50")}
              >
                <span className="min-w-0">
                  <span className="block truncate font-medium">{item.client.name}</span>
                  <span className="block truncate text-xs text-muted-foreground">
                    <span className="font-mono">{invoiceCode(item.code)}</span> · {formatPaise(item.outstandingPaise)} outstanding
                  </span>
                </span>
                <InvoiceStandingBadge standing={item.standing} />
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
