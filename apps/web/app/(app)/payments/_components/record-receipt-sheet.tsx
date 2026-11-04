"use client";

import { PAYMENT_METHODS, PAYMENT_METHOD_LABEL, type PaymentMethod } from "@fa/shared";
import { useState } from "react";
import { toast } from "sonner";
import { Field, invalidProps } from "@/components/patterns/field";
import { Form, FormErrorNote } from "@/components/patterns/form";
import { OptionPicker, useSettledSearch, type PickerOption } from "@/components/patterns/option-picker";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Textarea } from "@/components/ui/textarea";
import { PICKER_SIZE, useClientOptions } from "@/app/(app)/requirements/_components/queries";
import { receiptCode } from "@/lib/codes";
import { todayInIndia } from "@/lib/datetime";
import { formatPaise, rupeeInputToPaise } from "@/lib/money";
import { useCreateReceipt, type Receipt } from "./queries";

/**
 * "Record receipt" (T-859, F-126, D-243): money a client paid, with the date, how and the reference. It is
 * recorded unallocated; "Allocate" then splits it across the client's invoices, now or later.
 */
export function RecordReceiptSheet({ open, onOpenChange, onRecorded }: { open: boolean; onOpenChange: (open: boolean) => void; onRecorded: (receipt: Receipt) => void }) {
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent className="overflow-y-auto data-[side=right]:w-full data-[side=right]:sm:max-w-lg">
        <SheetHeader>
          <SheetTitle>Record receipt</SheetTitle>
          <SheetDescription>Money a client paid. Allocate it to their invoices next, or later.</SheetDescription>
        </SheetHeader>
        {open && <ReceiptForm onDone={() => onOpenChange(false)} onRecorded={onRecorded} />}
      </SheetContent>
    </Sheet>
  );
}

function ReceiptForm({ onDone, onRecorded }: { onDone: () => void; onRecorded: (receipt: Receipt) => void }) {
  const create = useCreateReceipt();
  const [client, setClient] = useState<PickerOption | null>(null);
  const [method, setMethod] = useState<PaymentMethod>("BANK_TRANSFER");
  const [clientError, setClientError] = useState<string | undefined>();
  const [amountError, setAmountError] = useState<string | null>(null);
  const search = useSettledSearch();
  const { data, error, isPending } = useClientOptions(true, search.q, { pageSize: PICKER_SIZE });

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const text = (name: string) => String(form.get(name) ?? "").trim();
    const amountPaise = rupeeInputToPaise(text("amount"));
    setClientError(client ? undefined : "Choose the client who paid.");
    setAmountError(amountPaise ? null : "Enter the amount received in rupees, like 5000 or 5000.50.");
    if (!client || !amountPaise) return;
    create.mutate(
      { clientId: client.id, amountPaise, receivedOn: text("receivedOn"), method, reference: text("reference") || null, notes: text("notes") || null },
      {
        onSuccess: (receipt) => {
          toast.success(`${receiptCode(receipt.code)} recorded for ${formatPaise(receipt.amountPaise)}.`);
          onDone();
          onRecorded(receipt);
        },
      },
    );
  };

  return (
    <Form error={create.error} className="flex flex-1 flex-col" onSubmit={onSubmit}>
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4 px-4">
        <OptionPicker
          id="clientId"
          label="Client"
          placeholder="Search by name, city or code"
          selected={client}
          onSelect={(option) => {
            setClient(option);
            setClientError(undefined);
          }}
          error={clientError}
          typed={search.typed}
          onType={search.setTyped}
          loadError={error}
          isPending={isPending}
          options={data?.items.map((c) => ({ id: c.id, title: c.name, detail: [c.industry, c.city].filter(Boolean).join(" · ") || "Client" }))}
          emptyHint={search.q === "" ? "There are no clients yet." : "No client matches."}
        />
        <Field id="amount" name="amountPaise" label="Amount received (₹)" required error={amountError}>
          <Input id="amount" name="amount" inputMode="decimal" placeholder="50000" autoComplete="off" className="tabular" {...invalidProps("amount", amountError)} />
        </Field>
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
        <Button type="submit" disabled={create.isPending}>
          {create.isPending ? "Saving…" : "Record receipt"}
        </Button>
      </SheetFooter>
    </Form>
  );
}
