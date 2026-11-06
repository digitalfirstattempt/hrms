"use client";

import { MAX_DISBURSEMENT_REFERENCE } from "@fa/shared";
import { useState } from "react";
import { toast } from "sonner";
import { Field } from "@/components/patterns/field";
import { Form, FormErrorNote } from "@/components/patterns/form";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { todayInIndia } from "@/lib/datetime";
import { formatPaise } from "@/lib/money";
import { useBatchDisbursement } from "./disbursement-queries";

/** "Record batch payment" (T-902, D-339): one bank file paid the ticked payslips; each is paid what is still owed, under one reference. */
export function BatchDisbursementDialog({
  open,
  payslipIds,
  owedPaise,
  onOpenChange,
  onDone,
}: {
  open: boolean;
  payslipIds: string[];
  owedPaise: number;
  onOpenChange: (open: boolean) => void;
  onDone: () => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>{open && <BatchForm payslipIds={payslipIds} owedPaise={owedPaise} onCancel={() => onOpenChange(false)} onDone={onDone} />}</DialogContent>
    </Dialog>
  );
}

function BatchForm({ payslipIds, owedPaise, onCancel, onDone }: { payslipIds: string[]; owedPaise: number; onCancel: () => void; onDone: () => void }) {
  const batch = useBatchDisbursement();
  const today = todayInIndia();
  const [reference, setReference] = useState("");
  const [paidOn, setPaidOn] = useState(today);
  const [error, setError] = useState<string | null>(null);

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!reference.trim()) {
      setError("Enter the bank reference.");
      return;
    }
    setError(null);
    batch.mutate(
      { payslipIds, reference: reference.trim(), paidOn },
      {
        onSuccess: (result) => {
          toast.success(`Recorded ${result.items.length} payments under ${reference.trim()}.`);
          onDone();
        },
      },
    );
  };

  return (
    <Form error={batch.error} className="grid gap-4" onSubmit={onSubmit}>
      <DialogHeader>
        <DialogTitle>Record batch payment</DialogTitle>
        <DialogDescription>
          {payslipIds.length} payslips, {formatPaise(owedPaise)} in all. Each is paid what is still owed on it. If one can&apos;t be paid, none is recorded.
        </DialogDescription>
      </DialogHeader>
      <Field id="reference" label="Bank reference" required error={error} hint="The reference of the bank file or transfer.">
        <Input id="reference" value={reference} maxLength={MAX_DISBURSEMENT_REFERENCE} onChange={(event) => setReference(event.target.value)} />
      </Field>
      <Field id="paidOn" label="Date" required>
        <Input id="paidOn" type="date" required max={today} value={paidOn} onChange={(event) => setPaidOn(event.target.value)} />
      </Field>
      <FormErrorNote />
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" disabled={batch.isPending}>
          {batch.isPending ? "Saving…" : "Record"}
        </Button>
      </DialogFooter>
    </Form>
  );
}
