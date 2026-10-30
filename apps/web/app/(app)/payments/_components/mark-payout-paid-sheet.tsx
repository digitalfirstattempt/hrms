"use client";

import { PAYMENT_METHODS, PAYMENT_METHOD_LABEL, type PaymentMethod } from "@fa/shared";
import { useState } from "react";
import { toast } from "sonner";
import { Field, invalidProps } from "@/components/patterns/field";
import { Form, FormErrorNote } from "@/components/patterns/form";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { vendorPayoutCode } from "@/lib/codes";
import { formatBusinessDate, todayInIndia } from "@/lib/datetime";
import { formatPaise, rupeeInputToPaise } from "@/lib/money";
import { useMarkPayoutPaid, type VendorPayout } from "./queries";

/**
 * "Mark paid" (T-514, D-100): the one payment that settles a vendor payout, always its whole amount. It takes the
 * date paid, how, a reference, any TDS withheld and the vendor's own invoice number. The API refuses a date in the
 * future or before the joining, and TDS above the amount; the form only checks that the numbers are valid.
 */
export function MarkPayoutPaidSheet({ payout, onOpenChange }: { payout: VendorPayout | null; onOpenChange: (open: boolean) => void }) {
  return (
    <Sheet open={payout !== null} onOpenChange={onOpenChange}>
      <SheetContent className="overflow-y-auto data-[side=right]:w-full data-[side=right]:sm:max-w-lg">
        <SheetHeader>
          <SheetTitle>Mark payout paid</SheetTitle>
          <SheetDescription>Record the payment sent to the vendor. It is no longer owed once saved.</SheetDescription>
        </SheetHeader>
        {payout && <PayForm key={payout.id} payout={payout} onDone={() => onOpenChange(false)} />}
      </SheetContent>
    </Sheet>
  );
}

function PayForm({ payout, onDone }: { payout: VendorPayout; onDone: () => void }) {
  const pay = useMarkPayoutPaid();
  const [method, setMethod] = useState<PaymentMethod>("BANK_TRANSFER");
  const [tdsError, setTdsError] = useState<string | null>(null);
  const today = todayInIndia();

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const text = (name: string) => String(form.get(name) ?? "").trim();
    const tdsPaise = rupeeInputToPaise(text("tds"));
    if (tdsPaise === undefined) {
      setTdsError("Enter the TDS in rupees, or leave it empty.");
      return;
    }
    setTdsError(null);
    pay.mutate(
      {
        id: payout.id,
        body: {
          paidOn: text("paidOn"),
          method,
          reference: text("reference") || null,
          tdsPaise: tdsPaise ?? 0,
          vendorInvoiceNo: text("vendorInvoiceNo") || null,
        },
      },
      {
        onSuccess: (paid) => {
          toast.success(`${vendorPayoutCode(paid.code)} paid: ${formatPaise(paid.amountPaise)} to ${paid.vendor.name}.`);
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
            <span className="min-w-0 truncate font-medium">{payout.vendor.name}</span>
            <span className="tabular text-base font-semibold">{formatPaise(payout.amountPaise)}</span>
          </span>
          <span className="text-xs text-muted-foreground">
            <span className="font-mono">{vendorPayoutCode(payout.code)}</span> · {payout.candidate.name} · joined {formatBusinessDate(payout.joiningDate)} · due {formatBusinessDate(payout.dueOn)}
          </span>
        </div>

        <div className="grid grid-cols-[minmax(0,1fr)] gap-4 sm:grid-cols-2">
          <Field id="paidOn" label="Date paid" required>
            <Input id="paidOn" name="paidOn" type="date" required defaultValue={today < payout.joiningDate ? payout.joiningDate : today} min={payout.joiningDate} max={today} />
          </Field>
          <Field id="payout-method" name="method" label="Paid by" required>
            <Select value={method} onValueChange={(v) => setMethod(PAYMENT_METHODS.find((m) => m === v) ?? "BANK_TRANSFER")}>
              <SelectTrigger id="payout-method" className="w-full">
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
        <div className="grid grid-cols-[minmax(0,1fr)] gap-4 sm:grid-cols-2">
          <Field id="tds" name="tdsPaise" label="TDS withheld (₹)" error={tdsError} hint="Tax you deducted and pay to the tax office for the vendor.">
            <Input id="tds" name="tds" inputMode="decimal" placeholder="0" autoComplete="off" className="tabular" {...invalidProps("tds", tdsError)} />
          </Field>
          <Field id="vendorInvoiceNo" label="Vendor's invoice number">
            <Input id="vendorInvoiceNo" name="vendorInvoiceNo" maxLength={100} autoComplete="off" />
          </Field>
        </div>
        <Field id="payout-reference" name="reference" label="Reference">
          <Input id="payout-reference" name="reference" maxLength={100} placeholder="UTR or cheque number" autoComplete="off" />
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
