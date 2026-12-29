"use client";

import { PAYMENT_METHOD_LABEL } from "@fa/shared";
import { useState } from "react";
import { toast } from "sonner";
import { Field, invalidProps } from "@/components/patterns/field";
import { Form, FormErrorNote } from "@/components/patterns/form";
import { LoadError } from "@/components/patterns/load-error";
import { VendorPayoutStatusBadge } from "@/components/patterns/vendor-payout-status-badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Sheet, SheetBody, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { vendorPayoutCode } from "@/lib/codes";
import { formatBusinessDate, kolkataDay } from "@/lib/datetime";
import { formatPaise, rupeeInputToPaise } from "@/lib/money";
import { payoutDueText } from "@/lib/vendor-payouts";
import { useCan } from "@/lib/permissions";
import { useAdjustPayout, usePayoutLedger, type VendorPayout, type VendorPayoutPayment } from "./queries";

/**
 * The payments and adjustments of one vendor payout (T-852, F-119, D-255), with what each client receipt released and
 * when that part falls due (T-1711, D-2220): every payment with its date, method,
 * reference and TDS (a reversed one struck through with who and why), every adjustment with its reason, and, for the
 * Owner and Accounts, a form to add an adjustment to a due payout and a Reverse button on each payment in force.
 * The figures are the API's.
 */
export function PayoutLedgerSheet({
  payout,
  canWrite,
  onOpenChange,
  onReversePayment,
}: {
  payout: VendorPayout | null;
  canWrite: boolean;
  onOpenChange: (open: boolean) => void;
  onReversePayment: (payout: VendorPayout, payment: { id: string; amountPaise: number }) => void;
}) {
  return (
    <Sheet open={payout !== null} onOpenChange={onOpenChange}>
      <SheetContent size="lg">
        <SheetHeader>
          <SheetTitle>Payments and adjustments</SheetTitle>
          <SheetDescription>Everything recorded against this payout.</SheetDescription>
        </SheetHeader>
        {payout && <LedgerBody key={payout.id} payout={payout} canWrite={canWrite} onReversePayment={onReversePayment} />}
      </SheetContent>
    </Sheet>
  );
}

function PaymentRow({ payment, canReverse, onReverse }: { payment: VendorPayoutPayment; canReverse: boolean; onReverse: () => void }) {
  const reversed = payment.reversedAt !== null;
  return (
    <li className="grid gap-1 rounded-md border px-3 py-2 text-sm">
      <span className="flex flex-wrap items-baseline justify-between gap-2">
        <span className={reversed ? "tabular font-medium line-through text-muted-foreground" : "tabular font-medium"}>{formatPaise(payment.amountPaise)}</span>
        <span className="text-xs text-muted-foreground">
          {formatBusinessDate(payment.paidOn)} · {PAYMENT_METHOD_LABEL[payment.method]}
        </span>
      </span>
      <span className="text-xs text-muted-foreground">
        {payment.reference ? <span className="font-mono">{payment.reference}</span> : "No reference"}
        {payment.tdsPaise > 0 && <> · TDS {formatPaise(payment.tdsPaise)}</>}
        {payment.vendorInvoiceNo && <> · Invoice {payment.vendorInvoiceNo}</>} · by {payment.paidBy.name}
      </span>
      {reversed ? (
        <span className="text-xs text-danger">
          Reversed by {payment.reversedBy?.name ?? "someone"}: {payment.reversalReason}
        </span>
      ) : (
        canReverse && (
          <Button type="button" variant="ghost" size="sm" className="justify-self-end" onClick={onReverse} aria-label={`Reverse the payment of ${formatPaise(payment.amountPaise)}`}>
            Reverse
          </Button>
        )
      )}
    </li>
  );
}

function LedgerBody({ payout, canWrite, onReversePayment }: { payout: VendorPayout; canWrite: boolean; onReversePayment: (payout: VendorPayout, payment: { id: string; amountPaise: number }) => void }) {
  const { data, isPending, error } = usePayoutLedger(payout.id);
  const canAdjust = useCan("vendor_payouts", "edit") && canWrite;
  const canReverse = useCan("vendor_payouts", "delete") && canWrite;
  return (
    <SheetBody className="gap-5">
      <div className="grid gap-1 rounded-md border bg-primary-soft px-3 py-2 text-sm">
        <span className="flex flex-wrap items-baseline justify-between gap-2">
          <span className="min-w-0 truncate font-medium">{payout.vendor.name}</span>
          <span className="tabular text-base font-semibold">{formatPaise(payout.outstandingPaise)} owed</span>
        </span>
        <span className="text-xs text-muted-foreground">
          <span className="font-mono">{vendorPayoutCode(payout.code)}</span> · {payout.candidate.name} · {formatPaise(payout.amountPaise)}
          {payout.adjustmentPaise !== 0 && ` ${payout.adjustmentPaise < 0 ? "−" : "+"} ${formatPaise(Math.abs(payout.adjustmentPaise))} adjusted`} · {formatPaise(payout.paidPaise)} paid
        </span>
        <span className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          <VendorPayoutStatusBadge status={payout.status} bucket={payout.bucket} />
          {payout.status === "DUE" && <span>{payoutDueText(payout)}</span>}
        </span>
      </div>

      {error ? (
        <LoadError error={error} />
      ) : isPending ? (
        <Skeleton className="h-24" />
      ) : (
        <>
          {data.releases.length > 0 && (
            <section className="grid gap-2" aria-label="Released by client receipts">
              <h3 className="text-overline uppercase">Released by client receipts</h3>
              <ul className="grid gap-2">
                {data.releases.map((release) => (
                  <li key={release.receivedOn} className="flex flex-wrap items-baseline justify-between gap-2 rounded-md border px-3 py-2 text-sm">
                    <span className="tabular font-medium">{formatPaise(release.releasedPaise)}</span>
                    <span className="text-xs text-muted-foreground">
                      Client paid {formatBusinessDate(release.receivedOn)} · due {formatBusinessDate(release.dueOn)}
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          )}
          <section className="grid gap-2" aria-label="Payments">
            <h3 className="text-overline uppercase">Payments</h3>
            {data.payments.length === 0 ? (
              <p className="text-sm text-muted-foreground">No payment yet.</p>
            ) : (
              <ul className="grid gap-2">
                {data.payments.map((payment) => (
                  <PaymentRow key={payment.id} payment={payment} canReverse={canReverse} onReverse={() => onReversePayment(payout, { id: payment.id, amountPaise: payment.amountPaise })} />
                ))}
              </ul>
            )}
          </section>
          <section className="grid gap-2" aria-label="Adjustments">
            <h3 className="text-overline uppercase">Adjustments</h3>
            {data.adjustments.length === 0 ? (
              <p className="text-sm text-muted-foreground">No adjustment.</p>
            ) : (
              <ul className="grid gap-2">
                {data.adjustments.map((adjustment) => (
                  <li key={adjustment.id} className="grid gap-1 rounded-md border px-3 py-2 text-sm">
                    <span className="flex flex-wrap items-baseline justify-between gap-2">
                      <span className="tabular font-medium">
                        {adjustment.amountPaise < 0 ? "−" : "+"} {formatPaise(Math.abs(adjustment.amountPaise))}
                      </span>
                      <span className="text-xs text-muted-foreground">{formatBusinessDate(kolkataDay(adjustment.createdAt))}</span>
                    </span>
                    <span className="text-xs whitespace-normal text-muted-foreground">
                      {adjustment.reason} · by {adjustment.by.name}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </>
      )}

      {canAdjust && payout.status === "DUE" && <AdjustForm payout={payout} />}
    </SheetBody>
  );
}

function AdjustForm({ payout }: { payout: VendorPayout }) {
  const adjust = useAdjustPayout();
  const [direction, setDirection] = useState<"deduct" | "add">("deduct");
  const [amountError, setAmountError] = useState<string | null>(null);
  const [reasonError, setReasonError] = useState<string | null>(null);

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const formEl = event.currentTarget;
    const form = new FormData(formEl);
    const paise = rupeeInputToPaise(String(form.get("amount") ?? "").trim());
    const reason = String(form.get("reason") ?? "").trim();
    setAmountError(paise === undefined || paise === null || paise <= 0 ? "Enter the amount in rupees." : null);
    setReasonError(reason ? null : "Give a reason for the adjustment.");
    if (paise === undefined || paise === null || paise <= 0 || !reason) return;
    adjust.mutate(
      { id: payout.id, body: { amountPaise: direction === "deduct" ? -paise : paise, reason } },
      {
        onSuccess: (updated) => {
          toast.success(`${vendorPayoutCode(updated.code)} adjusted: ${formatPaise(updated.outstandingPaise)} owed.`);
          formEl.reset();
        },
      },
    );
  };

  return (
    <Form error={adjust.error} className="grid gap-3 rounded-md border p-3" onSubmit={onSubmit} aria-label="Add an adjustment">
      <h3 className="text-overline uppercase">Add an adjustment</h3>
      <div className="flex gap-2" role="group" aria-label="Direction">
        <Button type="button" size="sm" variant={direction === "deduct" ? "default" : "outline"} aria-pressed={direction === "deduct"} onClick={() => setDirection("deduct")}>
          Deduct
        </Button>
        <Button type="button" size="sm" variant={direction === "add" ? "default" : "outline"} aria-pressed={direction === "add"} onClick={() => setDirection("add")}>
          Add
        </Button>
      </div>
      <Field id="adjust-amount" name="amount" label="Amount (₹)" required error={amountError}>
        <Input id="adjust-amount" name="amount" inputMode="decimal" autoComplete="off" className="tabular" {...invalidProps("adjust-amount", amountError)} />
      </Field>
      <Field id="adjust-reason" name="reason" label="Reason" required error={reasonError}>
        <Input id="adjust-reason" name="reason" maxLength={500} autoComplete="off" placeholder="For example replacement fee held back" {...invalidProps("adjust-reason", reasonError)} />
      </Field>
      <FormErrorNote />
      <Button type="submit" className="justify-self-end" disabled={adjust.isPending}>
        {adjust.isPending ? "Saving…" : "Save adjustment"}
      </Button>
    </Form>
  );
}
