"use client";

import { MAX_PAYOUT_APPROVAL_REASON, PAYMENT_METHODS, PAYMENT_METHOD_LABEL, isOwner, type PaymentMethod } from "@fa/shared";
import { useState } from "react";
import { toast } from "sonner";
import { Field, invalidProps } from "@/components/patterns/field";
import { Form, FormErrorNote } from "@/components/patterns/form";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { useCurrentUser } from "@/lib/session";
import { vendorPayoutCode } from "@/lib/codes";
import { formatBusinessDate, todayInIndia } from "@/lib/datetime";
import { formatPaise, rupeeInputToPaise } from "@/lib/money";
import { useMarkPayoutPaid, type VendorPayout } from "./queries";

/**
 * "Record payment" (T-514, D-100, T-852, D-255): one payment against a vendor payout, by default all that is still
 * owed; a smaller amount is a part payment and the payout stays due. It takes the amount, the date paid, how, a
 * reference, any TDS withheld in this payment and the vendor's own invoice number. The API refuses a date in the
 * future or before the joining, an amount over what is owed and TDS above the payment; the form only checks that
 * the numbers are valid.
 */
export function MarkPayoutPaidSheet({ payout, onOpenChange }: { payout: VendorPayout | null; onOpenChange: (open: boolean) => void }) {
  return (
    <Sheet open={payout !== null} onOpenChange={onOpenChange}>
      <SheetContent className="overflow-y-auto data-[side=right]:w-full data-[side=right]:sm:max-w-lg">
        <SheetHeader>
          <SheetTitle>Record payment</SheetTitle>
          <SheetDescription>Record money sent to the vendor. Pay all that is owed, or part of it and the rest later.</SheetDescription>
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
  const [amountError, setAmountError] = useState<string | null>(null);
  const today = todayInIndia();
  // Only the Owner may pay a payout that is not eligible, and must say why (T-1210, D-902).
  const owner = isOwner(useCurrentUser().role);
  const needsOverride = payout.eligibility !== "ELIGIBLE" && owner;
  // What the client's receipts let be paid now (T-1711, D-2221); null when no client invoice caps it.
  const payableNow = payout.releasedPaise === null ? null : Math.min(payout.outstandingPaise, Math.max(0, payout.releasedPaise - payout.paidPaise));
  const [overrideError, setOverrideError] = useState<string | null>(null);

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
    const amountPaise = rupeeInputToPaise(text("amount"));
    if (amountPaise === undefined || amountPaise === null || amountPaise <= 0) {
      setAmountError("Enter the amount paid in rupees.");
      return;
    }
    setAmountError(null);
    if (needsOverride && !text("overrideReason")) {
      setOverrideError("Give a reason.");
      return;
    }
    setOverrideError(null);
    pay.mutate(
      {
        id: payout.id,
        body: {
          amountPaise,
          paidOn: text("paidOn"),
          method,
          reference: text("reference") || null,
          tdsPaise: tdsPaise ?? 0,
          vendorInvoiceNo: text("vendorInvoiceNo") || null,
          overrideReason: needsOverride ? text("overrideReason") : null,
        },
      },
      {
        onSuccess: (paid) => {
          toast.success(paid.status === "PAID" ? `${vendorPayoutCode(paid.code)} paid in full to ${paid.vendor.name}.` : `${vendorPayoutCode(paid.code)}: ${formatPaise(paid.outstandingPaise)} still owed to ${paid.vendor.name}.`);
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
            <span className="tabular text-base font-semibold">{formatPaise(payout.outstandingPaise)} owed</span>
          </span>
          <span className="text-xs text-muted-foreground">
            <span className="font-mono">{vendorPayoutCode(payout.code)}</span> · {payout.candidate.name} · joined {formatBusinessDate(payout.joiningDate)} · due {formatBusinessDate(payout.dueOn)}
          </span>
        </div>

        <Field id="amount" name="amount" label="Amount paid (₹)" required error={amountError} hint={payableNow !== null && payableNow < payout.outstandingPaise ? `The client's receipts release ${formatPaise(payableNow)} now of the ${formatPaise(payout.outstandingPaise)} owed. Include any TDS.` : `Up to ${formatPaise(payout.outstandingPaise)}. A smaller amount leaves the rest owed. Include any TDS.`}>
          <Input id="amount" name="amount" inputMode="decimal" required autoComplete="off" className="tabular" defaultValue={((payableNow !== null && payableNow > 0 ? payableNow : payout.outstandingPaise) / 100).toFixed(2)} {...invalidProps("amount", amountError)} />
        </Field>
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
          <Field id="tds" name="tdsPaise" label="TDS withheld (₹)" error={tdsError} hint="Tax deducted from this payment, paid to the tax office.">
            <Input id="tds" name="tds" inputMode="decimal" placeholder="0" autoComplete="off" className="tabular" {...invalidProps("tds", tdsError)} />
          </Field>
          <Field id="vendorInvoiceNo" label="Vendor's invoice number">
            <Input id="vendorInvoiceNo" name="vendorInvoiceNo" maxLength={100} autoComplete="off" />
          </Field>
        </div>
        <Field id="payout-reference" name="reference" label="Reference">
          <Input id="payout-reference" name="reference" maxLength={100} placeholder="UTR or cheque number" autoComplete="off" />
        </Field>
        {needsOverride && (
          <Field id="overrideReason" name="overrideReason" label="Reason for paying early" required error={overrideError} hint="This payout is not eligible. As Owner you can pay it anyway; the reason is kept on its history.">
            <Input id="overrideReason" name="overrideReason" maxLength={MAX_PAYOUT_APPROVAL_REASON} autoComplete="off" {...invalidProps("overrideReason", overrideError)} />
          </Field>
        )}
        <FormErrorNote />
      </div>
      <SheetFooter className="sm:flex-row sm:justify-end">
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" disabled={pay.isPending}>
          {pay.isPending ? "Saving…" : "Record payment"}
        </Button>
      </SheetFooter>
    </Form>
  );
}
