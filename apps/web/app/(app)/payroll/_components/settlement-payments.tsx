"use client";

import { DEFAULT_PAGE_SIZE, DISBURSEMENT_STATUS_LABEL, MAX_DISBURSEMENT_REASON, MAX_DISBURSEMENT_REFERENCE, type DisbursementOutcome, type DisbursementStatus } from "@fa/shared";
import { Plus, Undo2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Field } from "@/components/patterns/field";
import { Form, FormErrorNote } from "@/components/patterns/form";
import { LoadError } from "@/components/patterns/load-error";
import { Pager } from "@/components/patterns/pager";
import { StatusBadge, type Tone } from "@/components/patterns/status-badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
import { formatBusinessDate, formatMonth, todayInIndia } from "@/lib/datetime";
import { formatPaise } from "@/lib/money";
import { usePaySettlement, useReverseSettlementPayment, useSettlementPayments, type SettlementPayment, type SettlementPaymentRow } from "./settlement-payment-queries";

const STATUS_TONE: Record<DisbursementStatus, Tone> = { PAID: "success", FAILED: "danger", REVERSED: "warning" };

const STATE_LABEL: Record<SettlementPaymentRow["state"], string> = { PAID: "Paid", UNPAID: "Unpaid", NOTHING_DUE: "Nothing to pay" };

/**
 * Final settlements to pay (T-1092, F-171, D-1105): the month's approved settlements with their bank payments. The amount is the settlement's net,
 * recorded paid once; a failed payment can be tried again and a paid one reversed. Every figure is the API's.
 */
export function SettlementPayments({ month, q }: { month: string; q: string }) {
  const [page, setPage] = useState(1);
  const [paying, setPaying] = useState<SettlementPaymentRow | null>(null);
  const [reversing, setReversing] = useState<SettlementPayment | null>(null);
  const { data, error, isPending } = useSettlementPayments({ month, q: q || undefined, page, pageSize: DEFAULT_PAGE_SIZE });

  if (error) return <LoadError error={error} />;
  if (isPending || (data.total === 0 && data.totals.approvedPaise === 0)) return null;

  return (
    <section className="grid grid-cols-[minmax(0,1fr)] gap-2" aria-labelledby="settlement-payments-title">
      <div>
        <h2 id="settlement-payments-title" className="text-base font-semibold">
          Final settlements
        </h2>
        <p className="text-sm text-muted-foreground">
          Approved for {formatMonth(month)}: {formatPaise(data.totals.approvedPaise)}, paid {formatPaise(data.totals.paidPaise)}, still to pay {formatPaise(data.totals.unpaidPaise)} ({data.totals.unpaidCount}).
        </p>
      </div>
      <div className="rounded-xl border bg-card">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="text-overline uppercase">Employee</TableHead>
              <TableHead className="text-overline uppercase">Last day</TableHead>
              <TableHead className="text-overline text-right uppercase">Net settlement</TableHead>
              <TableHead className="text-overline uppercase">Status</TableHead>
              <TableHead className="text-overline text-right uppercase">Payments</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {data.items.map((row) => {
              const paid = row.payments.find((p) => p.status === "PAID");
              return (
                <TableRow key={row.settlementId}>
                  <TableCell className="font-medium">{row.employee.name}</TableCell>
                  <TableCell className="whitespace-nowrap">{formatBusinessDate(row.lastWorkingDay)}</TableCell>
                  <TableCell className="tabular text-right whitespace-nowrap">{formatPaise(row.netPaise)}</TableCell>
                  <TableCell>
                    <div className="flex flex-wrap gap-1">
                      <StatusBadge tone={row.state === "PAID" ? "success" : "neutral"}>{STATE_LABEL[row.state]}</StatusBadge>
                      {row.failedCount > 0 && <StatusBadge tone="danger">{row.failedCount} refused</StatusBadge>}
                      {row.reversedCount > 0 && <StatusBadge tone="warning">{row.reversedCount} reversed</StatusBadge>}
                    </div>
                    {paid && (
                      <span className="mt-1 block font-mono text-xs break-all text-muted-foreground">
                        {paid.reference} · {formatBusinessDate(paid.paidOn)}
                      </span>
                    )}
                    {row.payments
                      .filter((p) => p.status !== "PAID")
                      .map((p) => (
                        <span key={p.id} className="mt-1 block text-xs text-muted-foreground">
                          {DISBURSEMENT_STATUS_LABEL[p.status]} · {p.reference} · {p.failureReason ?? p.reverseReason}
                        </span>
                      ))}
                  </TableCell>
                  <TableCell className="text-right">
                    {paid ? (
                      <Button variant="outline" size="sm" onClick={() => setReversing(paid)} aria-label={`Reverse the settlement payment ${paid.reference} for ${row.employee.name}`}>
                        <Undo2 /> Reverse
                      </Button>
                    ) : row.state === "NOTHING_DUE" ? null : (
                      <Button variant="outline" size="sm" onClick={() => setPaying(row)} aria-label={`Record a settlement payment for ${row.employee.name}`}>
                        <Plus /> Record
                      </Button>
                    )}
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
        <div className="border-t px-4 py-3">
          <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={setPage} />
        </div>
      </div>
      <Dialog open={paying !== null} onOpenChange={(open) => !open && setPaying(null)}>
        <DialogContent>{paying && <PayForm key={paying.settlementId} row={paying} onDone={() => setPaying(null)} />}</DialogContent>
      </Dialog>
      <Dialog open={reversing !== null} onOpenChange={(open) => !open && setReversing(null)}>
        <DialogContent>{reversing && <ReverseForm key={reversing.id} item={reversing} onDone={() => setReversing(null)} />}</DialogContent>
      </Dialog>
    </section>
  );
}

function PayForm({ row, onDone }: { row: SettlementPaymentRow; onDone: () => void }) {
  const pay = usePaySettlement();
  const today = todayInIndia();
  const [outcome, setOutcome] = useState<DisbursementOutcome>("PAID");
  const [reference, setReference] = useState("");
  const [paidOn, setPaidOn] = useState(today);
  const [reason, setReason] = useState("");
  const [errors, setErrors] = useState<{ reference?: string; reason?: string }>({});

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const next = {
      reference: reference.trim() ? undefined : "Enter the bank reference.",
      reason: outcome === "FAILED" && !reason.trim() ? "Enter the bank's reason for the failure." : undefined,
    };
    setErrors(next);
    if (next.reference || next.reason) return;
    pay.mutate(
      { settlementId: row.settlementId, outcome, reference: reference.trim(), paidOn, reason: outcome === "FAILED" ? reason.trim() : undefined },
      {
        onSuccess: () => {
          toast.success(outcome === "PAID" ? `Settlement of ${formatPaise(row.netPaise)} recorded paid for ${row.employee.name}.` : `Failed payment recorded for ${row.employee.name}.`);
          onDone();
        },
      },
    );
  };

  return (
    <Form error={pay.error} className="grid gap-4" onSubmit={onSubmit}>
      <DialogHeader>
        <DialogTitle>Record settlement payment</DialogTitle>
        <DialogDescription>
          {row.employee.name}, last day {formatBusinessDate(row.lastWorkingDay)}. The settlement is {formatPaise(row.netPaise)}, paid in full and once.
        </DialogDescription>
      </DialogHeader>
      <fieldset className="grid grid-cols-[minmax(0,1fr)] gap-2">
        <legend className="mb-2 text-sm font-medium">What the bank did</legend>
        <div className="flex flex-wrap gap-4 text-sm">
          <label className="inline-flex items-center gap-2">
            <input type="radio" name="settlement-outcome" checked={outcome === "PAID"} onChange={() => setOutcome("PAID")} /> Paid it
          </label>
          <label className="inline-flex items-center gap-2">
            <input type="radio" name="settlement-outcome" checked={outcome === "FAILED"} onChange={() => setOutcome("FAILED")} /> Refused it
          </label>
        </div>
      </fieldset>
      <Field id="settlement-reference" label="Bank reference" required error={errors.reference} hint="The UTR or transaction number on the bank statement.">
        <Input id="settlement-reference" value={reference} maxLength={MAX_DISBURSEMENT_REFERENCE} onChange={(event) => setReference(event.target.value)} />
      </Field>
      <Field id="settlement-paid-on" label="Date" required>
        <Input id="settlement-paid-on" type="date" required max={today} value={paidOn} onChange={(event) => setPaidOn(event.target.value)} />
      </Field>
      {outcome === "FAILED" && (
        <Field id="settlement-reason" label="Bank's reason" required error={errors.reason}>
          <Textarea id="settlement-reason" value={reason} maxLength={MAX_DISBURSEMENT_REASON} onChange={(event) => setReason(event.target.value)} placeholder="Why the bank refused it" />
        </Field>
      )}
      <FormErrorNote />
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" disabled={pay.isPending}>
          {pay.isPending ? "Saving…" : "Record"}
        </Button>
      </DialogFooter>
    </Form>
  );
}

function ReverseForm({ item, onDone }: { item: SettlementPayment; onDone: () => void }) {
  const reverse = useReverseSettlementPayment();
  const [reason, setReason] = useState("");
  const [reasonError, setReasonError] = useState<string | null>(null);

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!reason.trim()) {
      setReasonError("Give a reason for the reversal.");
      return;
    }
    setReasonError(null);
    reverse.mutate(
      { id: item.id, reason: reason.trim() },
      {
        onSuccess: () => {
          toast.success(`${formatPaise(item.amountPaise)} reversed. The settlement is unpaid again.`);
          onDone();
        },
      },
    );
  };

  return (
    <Form error={reverse.error} className="grid gap-4" onSubmit={onSubmit}>
      <DialogHeader>
        <DialogTitle>Reverse this settlement payment?</DialogTitle>
        <DialogDescription>
          {formatPaise(item.amountPaise)} under {item.reference} is unpaid again. The row stays in the history. Use this when the bank took the money back.
        </DialogDescription>
      </DialogHeader>
      <Field id="settlement-reverse-reason" label="Reason" required error={reasonError ?? undefined}>
        <Textarea id="settlement-reverse-reason" value={reason} maxLength={MAX_DISBURSEMENT_REASON} onChange={(event) => setReason(event.target.value)} placeholder="Why the money came back" />
      </Field>
      <FormErrorNote />
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" variant="destructive" disabled={reverse.isPending}>
          {reverse.isPending ? "Reversing…" : "Reverse payment"}
        </Button>
      </DialogFooter>
    </Form>
  );
}
