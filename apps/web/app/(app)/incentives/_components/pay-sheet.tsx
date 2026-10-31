"use client";

import { PAYMENT_METHODS, PAYMENT_METHOD_LABEL, type PaymentMethod } from "@fa/shared";
import { useState } from "react";
import { toast } from "sonner";
import { Field } from "@/components/patterns/field";
import { Form, FormErrorNote } from "@/components/patterns/form";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { incentiveCode } from "@/lib/codes";
import { todayInIndia } from "@/lib/datetime";
import { formatPaise } from "@/lib/money";
import { usePayIncentive, type Incentive } from "./queries";

/**
 * "Pay now" (T-783, D-119): pays an approved incentive by hand, outside payroll, always its whole amount. Without it the
 * monthly payroll run pays the incentive on the payslip. The API refuses a date in the future or before the day it was
 * approved; the form only asks for the date, how and a reference.
 */
export function PaySheet({ incentive, onOpenChange }: { incentive: Incentive | null; onOpenChange: (open: boolean) => void }) {
  return (
    <Sheet open={incentive !== null} onOpenChange={onOpenChange}>
      <SheetContent className="overflow-y-auto data-[side=right]:w-full data-[side=right]:sm:max-w-lg">
        <SheetHeader>
          <SheetTitle>Pay incentive now</SheetTitle>
          <SheetDescription>Record a payment made outside payroll. It will not appear on a payslip.</SheetDescription>
        </SheetHeader>
        {incentive && <PayForm key={incentive.id} incentive={incentive} onDone={() => onOpenChange(false)} />}
      </SheetContent>
    </Sheet>
  );
}

function PayForm({ incentive, onDone }: { incentive: Incentive; onDone: () => void }) {
  const pay = usePayIncentive();
  const [method, setMethod] = useState<PaymentMethod>("BANK_TRANSFER");
  const today = todayInIndia();
  // The day it was approved, the earliest the API accepts; the API sends no timestamp for it, so only `max` is set here.
  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const text = (name: string) => String(form.get(name) ?? "").trim();
    pay.mutate(
      { id: incentive.id, body: { paidOn: text("paidOn"), method, reference: text("reference") || null } },
      {
        onSuccess: (paid) => {
          toast.success(`${incentiveCode(paid.code)} paid: ${formatPaise(paid.amountPaise)} to ${paid.recipient.name}.`);
          onDone();
        },
      },
    );
  };

  return (
    <Form error={pay.error} className="flex flex-1 flex-col" onSubmit={onSubmit}>
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4 px-4">
        <div className="grid gap-1 rounded-md border bg-primary-soft px-3 py-2 text-sm">
          <span className="flex flex-wrap items-baseline justify-between gap-2">
            <span className="min-w-0 truncate font-medium">{incentive.recipient.name}</span>
            <span className="tabular text-base font-semibold">{formatPaise(incentive.amountPaise)}</span>
          </span>
          <span className="text-xs text-muted-foreground">
            <span className="font-mono">{incentiveCode(incentive.code)}</span> · {incentive.ruleName}
            {incentive.candidate && ` · ${incentive.candidate.name}`}
          </span>
        </div>
        <div className="grid grid-cols-[minmax(0,1fr)] gap-4 sm:grid-cols-2">
          <Field id="paidOn" label="Date paid" required>
            <Input id="paidOn" name="paidOn" type="date" required defaultValue={today} max={today} />
          </Field>
          <Field id="incentive-method" name="method" label="Paid by" required>
            <Select value={method} onValueChange={(v) => setMethod(PAYMENT_METHODS.find((m) => m === v) ?? "BANK_TRANSFER")}>
              <SelectTrigger id="incentive-method" className="w-full">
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
        <Field id="incentive-reference" name="reference" label="Reference">
          <Input id="incentive-reference" name="reference" maxLength={100} placeholder="UTR or cheque number" autoComplete="off" />
        </Field>
        <FormErrorNote />
      </div>
      <SheetFooter className="sm:flex-row sm:justify-end">
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" disabled={pay.isPending}>
          {pay.isPending ? "Saving…" : "Mark paid"}
        </Button>
      </SheetFooter>
    </Form>
  );
}
