"use client";

import { useState } from "react";
import { toast } from "sonner";
import { Field, invalidProps } from "@/components/patterns/field";
import { Form, FormErrorNote } from "@/components/patterns/form";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { invoiceCode } from "@/lib/codes";
import { useVoidInvoice, type Invoice } from "./queries";

/**
 * "Void invoice" (T-501, D-038): confirms voiding a wrong invoice, with the reason the audit row keeps.
 * Its candidates can be billed again on a new invoice. A void invoice can't be undone.
 */
export function VoidInvoiceDialog({ invoice, onOpenChange }: { invoice: Invoice | null; onOpenChange: (open: boolean) => void }) {
  return (
    <Dialog open={invoice !== null} onOpenChange={onOpenChange}>
      <DialogContent>{invoice && <VoidForm key={invoice.id} invoice={invoice} onDone={() => onOpenChange(false)} />}</DialogContent>
    </Dialog>
  );
}

function VoidForm({ invoice, onDone }: { invoice: Invoice; onDone: () => void }) {
  const voidInvoice = useVoidInvoice();
  const [reason, setReason] = useState("");
  const [reasonError, setReasonError] = useState<string | null>(null);
  const code = invoiceCode(invoice.code);

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!reason.trim()) {
      setReasonError("Give a reason for voiding.");
      return;
    }
    setReasonError(null);
    voidInvoice.mutate(
      { id: invoice.id, reason: reason.trim() },
      {
        onSuccess: () => {
          toast.success(`${code} voided. Its candidates can be invoiced again.`);
          onDone();
        },
      },
    );
  };

  return (
    <Form error={voidInvoice.error} className="grid gap-4" onSubmit={onSubmit}>
      <DialogHeader>
        <DialogTitle>Void invoice {code}?</DialogTitle>
        <DialogDescription>
          The invoice to {invoice.client.name} is marked void and its candidates can be billed again on a new invoice. This can&apos;t be undone.
        </DialogDescription>
      </DialogHeader>
      <Field id="void-reason" name="reason" label="Reason" required error={reasonError}>
        <Textarea
          id="void-reason"
          value={reason}
          onChange={(event) => setReason(event.target.value)}
          maxLength={500}
          placeholder="What was wrong with it"
          {...invalidProps("void-reason", reasonError)}
        />
      </Field>
      <FormErrorNote />
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" variant="destructive" disabled={voidInvoice.isPending}>
          {voidInvoice.isPending ? "Voiding…" : "Void invoice"}
        </Button>
      </DialogFooter>
    </Form>
  );
}
