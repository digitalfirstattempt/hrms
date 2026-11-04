"use client";

import { useState } from "react";
import { toast } from "sonner";
import { Field, invalidProps } from "@/components/patterns/field";
import { Form, FormErrorNote } from "@/components/patterns/form";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { receiptCode } from "@/lib/codes";
import { formatPaise } from "@/lib/money";
import { useVoidReceipt, type Receipt } from "./queries";

/**
 * "Void receipt" (T-859, D-243): confirms taking a receipt entered by mistake out of the books, with the
 * reason the receipt keeps. Only a receipt with nothing allocated can be voided; reverse its payments first.
 */
export function VoidReceiptDialog({ receipt, onOpenChange }: { receipt: Receipt | null; onOpenChange: (open: boolean) => void }) {
  return (
    <Dialog open={receipt !== null} onOpenChange={onOpenChange}>
      <DialogContent>{receipt && <VoidForm key={receipt.id} receipt={receipt} onDone={() => onOpenChange(false)} />}</DialogContent>
    </Dialog>
  );
}

function VoidForm({ receipt, onDone }: { receipt: Receipt; onDone: () => void }) {
  const voidReceipt = useVoidReceipt();
  const [reason, setReason] = useState("");
  const [reasonError, setReasonError] = useState<string | null>(null);
  const code = receiptCode(receipt.code);

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!reason.trim()) {
      setReasonError("Give a reason for voiding.");
      return;
    }
    setReasonError(null);
    voidReceipt.mutate(
      { id: receipt.id, reason: reason.trim() },
      {
        onSuccess: () => {
          toast.success(`${code} voided.`);
          onDone();
        },
      },
    );
  };

  return (
    <Form error={voidReceipt.error} className="grid gap-4" onSubmit={onSubmit}>
      <DialogHeader>
        <DialogTitle>Void receipt {code}?</DialogTitle>
        <DialogDescription>
          {formatPaise(receipt.amountPaise)} from {receipt.client.name} is taken out of the books. This can&apos;t be undone.
        </DialogDescription>
      </DialogHeader>
      <Field id="void-reason" name="reason" label="Reason" required error={reasonError}>
        <Textarea
          id="void-reason"
          value={reason}
          onChange={(event) => setReason(event.target.value)}
          maxLength={500}
          placeholder="Why it is being voided, for example entered twice"
          {...invalidProps("void-reason", reasonError)}
        />
      </Field>
      <FormErrorNote />
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" variant="destructive" disabled={voidReceipt.isPending}>
          {voidReceipt.isPending ? "Voiding…" : "Void receipt"}
        </Button>
      </DialogFooter>
    </Form>
  );
}
