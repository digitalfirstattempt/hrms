"use client";

import { MAX_DISBURSEMENT_REASON, MAX_DISBURSEMENT_REFERENCE, type DisbursementOutcome } from "@fa/shared";
import { useState } from "react";
import { toast } from "sonner";
import { Field } from "@/components/patterns/field";
import { Form, FormErrorNote } from "@/components/patterns/form";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { todayInIndia } from "@/lib/datetime";
import { formatPaise, paiseToRupeeInput } from "@/lib/money";
import { parseAmount } from "./disbursement";
import { useRecordDisbursement, type ReconciliationRow } from "./disbursement-queries";
import { payslipCode, payslipPeriodPhrase } from "./format";

/** "Record payment" (T-902, D-339): the bank paid a payslip, in full or in part, or refused to, with the bank's reason. */
export function RecordDisbursementDialog({ row, onOpenChange }: { row: ReconciliationRow | null; onOpenChange: (open: boolean) => void }) {
  return (
    <Dialog open={row !== null} onOpenChange={onOpenChange}>
      <DialogContent>{row && <RecordForm key={row.id} row={row} onDone={() => onOpenChange(false)} />}</DialogContent>
    </Dialog>
  );
}

function RecordForm({ row, onDone }: { row: ReconciliationRow; onDone: () => void }) {
  const record = useRecordDisbursement();
  const today = todayInIndia();
  const [outcome, setOutcome] = useState<DisbursementOutcome>("PAID");
  const [amount, setAmount] = useState(paiseToRupeeInput(row.balancePaise));
  const [reference, setReference] = useState("");
  const [paidOn, setPaidOn] = useState(today);
  const [reason, setReason] = useState("");
  const [errors, setErrors] = useState<{ amount?: string; reference?: string; reason?: string }>({});
  const code = payslipCode(row.code);

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const parsed = parseAmount(amount, outcome === "PAID" ? row.balancePaise : row.netPaise);
    const next = {
      amount: "error" in parsed ? parsed.error : undefined,
      reference: reference.trim() ? undefined : "Enter the bank reference.",
      reason: outcome === "FAILED" && !reason.trim() ? "Enter the bank's reason for the failure." : undefined,
    };
    setErrors(next);
    if (next.amount || next.reference || next.reason || "error" in parsed) return;
    record.mutate(
      { payslipId: row.id, outcome, amountPaise: parsed.paise, reference: reference.trim(), paidOn, reason: outcome === "FAILED" ? reason.trim() : undefined },
      {
        onSuccess: () => {
          toast.success(outcome === "PAID" ? `Payment of ${formatPaise(parsed.paise)} recorded for ${code}.` : `Failed payment recorded for ${code}.`);
          onDone();
        },
      },
    );
  };

  return (
    <Form error={record.error} className="grid gap-4" onSubmit={onSubmit}>
      <DialogHeader>
        <DialogTitle>Record payment for {code}</DialogTitle>
        <DialogDescription>
          {row.employee.name}, {payslipPeriodPhrase(row)}. Net pay {formatPaise(row.netPaise)}, still owed {formatPaise(row.balancePaise)}.
        </DialogDescription>
      </DialogHeader>
      <fieldset className="grid grid-cols-[minmax(0,1fr)] gap-2">
        <legend className="mb-2 text-sm font-medium">What the bank did</legend>
        <div className="flex flex-wrap gap-4 text-sm">
          <label className="inline-flex items-center gap-2">
            <input
              type="radio"
              name="disbursement-outcome"
              checked={outcome === "PAID"}
              onChange={() => {
                setOutcome("PAID");
                setAmount(paiseToRupeeInput(row.balancePaise));
              }}
            />{" "}
            Paid it
          </label>
          <label className="inline-flex items-center gap-2">
            <input type="radio" name="disbursement-outcome" checked={outcome === "FAILED"} onChange={() => setOutcome("FAILED")} /> Refused it
          </label>
        </div>
      </fieldset>
      <Field id="amountPaise" label="Amount (₹)" required error={errors.amount}>
        <Input id="amountPaise" inputMode="decimal" value={amount} onChange={(event) => setAmount(event.target.value)} />
      </Field>
      <Field id="reference" label="Bank reference" required error={errors.reference} hint="The UTR or transaction number on the bank statement.">
        <Input id="reference" value={reference} maxLength={MAX_DISBURSEMENT_REFERENCE} onChange={(event) => setReference(event.target.value)} />
      </Field>
      <Field id="paidOn" label="Date" required>
        <Input id="paidOn" type="date" required max={today} value={paidOn} onChange={(event) => setPaidOn(event.target.value)} />
      </Field>
      {outcome === "FAILED" && (
        <Field id="reason" label="Bank's reason" required error={errors.reason}>
          <Textarea id="reason" value={reason} maxLength={MAX_DISBURSEMENT_REASON} onChange={(event) => setReason(event.target.value)} placeholder="Why the bank refused it" />
        </Field>
      )}
      <FormErrorNote />
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" disabled={record.isPending}>
          {record.isPending ? "Saving…" : "Record"}
        </Button>
      </DialogFooter>
    </Form>
  );
}
