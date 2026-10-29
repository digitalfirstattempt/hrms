"use client";

import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { errorMessage } from "@/lib/api/errors";
import { invoiceCode } from "@/lib/codes";
import { useSendInvoiceEmail, type Invoice } from "./queries";

/**
 * "Send by email" (T-511, D-099): confirms mailing the invoice PDF to the client's primary contact.
 * The API picks the address; its refusals (no contact, email not set up, void) and a mail server
 * failure come back as sentences and show as a toast. The attempt appears in the invoice's history.
 */
export function SendInvoiceEmailDialog({ invoice, onOpenChange }: { invoice: Invoice | null; onOpenChange: (open: boolean) => void }) {
  return (
    <Dialog open={invoice !== null} onOpenChange={onOpenChange}>
      <DialogContent>{invoice && <SendForm key={invoice.id} invoice={invoice} onDone={() => onOpenChange(false)} />}</DialogContent>
    </Dialog>
  );
}

function SendForm({ invoice, onDone }: { invoice: Invoice; onDone: () => void }) {
  const send = useSendInvoiceEmail();
  const code = invoiceCode(invoice.code);

  const onSend = () =>
    send.mutate(invoice.id, {
      onSuccess: (row) => {
        toast.success(`${code} emailed to ${row.toEmail}.`);
        onDone();
      },
      onError: (error) => {
        toast.error(errorMessage(error));
        onDone();
      },
    });

  return (
    <>
      <DialogHeader>
        <DialogTitle>Email invoice {code}?</DialogTitle>
        <DialogDescription>
          The invoice PDF goes to the primary contact of {invoice.client.name}. You can send it again later; every send is listed on the invoice.
        </DialogDescription>
      </DialogHeader>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <Button type="button" disabled={send.isPending} onClick={onSend}>
          {send.isPending ? "Sending…" : "Send email"}
        </Button>
      </DialogFooter>
    </>
  );
}
