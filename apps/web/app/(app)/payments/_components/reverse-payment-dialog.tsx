"use client";

import { useState } from "react";
import { toast } from "sonner";
import { Field, invalidProps } from "@/components/patterns/field";
import { Form, FormErrorNote } from "@/components/patterns/form";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { paymentCode, receiptCode } from "@/lib/codes";
import { formatPaise } from "@/lib/money";
import { useReversePayment, type Payment } from "./queries";

/**
 * "Reverse payment" (T-502, D-039): confirms taking a wrongly recorded payment back, with the reason the
 * audit row keeps. The invoice owes the money again. It can't be undone; record the payment again if it was right.
 */
export function ReversePaymentDialog({ payment, onOpenChange }: { payment: Payment | null; onOpenChange: (open: boolean) => void }) {
  return (
    <Dialog open={payment !== null} onOpenChange={onOpenChange}>
      <DialogContent>{payment && <ReverseForm key={payment.id} payment={payment} onDone={() => onOpenChange(false)} />}</DialogContent>
    </Dialog>
  );
}

function ReverseForm({ payment, onDone }: { payment: Payment; onDone: () => void }) {
  const reverse = useReversePayment();
  const [reason, setReason] = useState("");
  const [reasonError, setReasonError] = useState<string | null>(null);
  const code = paymentCode(payment.code);

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!reason.trim()) {
      setReasonError("Give a reason for reversing.");
      return;
    }
    setReasonError(null);
    reverse.mutate(
      { id: payment.id, reason: reason.trim() },
      {
        onSuccess: () => {
          toast.success(`${code} reversed. ${payment.invoice.number} owes it again; the cash is unallocated on ${receiptCode(payment.receipt.code)}.`);
          onDone();
        },
      },
    );
  };

  return (
    <Form error={reverse.error} className="grid gap-4" onSubmit={onSubmit}>
      <DialogHeader>
        <DialogTitle>Reverse payment {code}?</DialogTitle>
        <DialogDescription>
          {formatPaise(payment.amountPaise)}
          {payment.tdsPaise > 0 ? ` and ${formatPaise(payment.tdsPaise)} TDS` : ""} from {payment.invoice.client.name} is taken off {payment.invoice.number}, which owes it again. The cash goes back to {receiptCode(payment.receipt.code)} as unallocated. This can&apos;t be undone.
        </DialogDescription>
      </DialogHeader>
      <Field id="reverse-reason" name="reason" label="Reason" required error={reasonError}>
        <Textarea
          id="reverse-reason"
          value={reason}
          onChange={(event) => setReason(event.target.value)}
          maxLength={500}
          placeholder="Why it is being reversed, for example a bounced cheque"
          {...invalidProps("reverse-reason", reasonError)}
        />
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
