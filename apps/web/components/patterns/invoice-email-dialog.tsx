"use client";

import type { InvoiceEmailKind } from "@fa/shared";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { errorMessage } from "@/lib/api/errors";
import { useEmailInvoice } from "@/lib/invoice-emails";

/** What the dialog needs of an invoice: the invoice sheet passes the full invoice, the Payments page a list row. */
type MailableInvoice = { id: string; number: string; client: { name: string } };

const COPY: Record<InvoiceEmailKind, { title: (number: string) => string; body: (client: string) => string; action: string; sent: (number: string, to: string) => string }> = {
  INVOICE: {
    title: (number) => `Email invoice ${number}?`,
    body: (client) => `The invoice PDF goes to the primary contact of ${client}. You can send it again later; every send is listed on the invoice.`,
    action: "Send email",
    sent: (number, to) => `${number} emailed to ${to}.`,
  },
  REMINDER: {
    title: (number) => `Send a reminder for ${number}?`,
    body: (client) =>
      `A note that the invoice is overdue, with what is still owed and the invoice PDF, goes to the primary contact of ${client}. A further reminder can go only after a few days; every reminder is listed on the invoice.`,
    action: "Send reminder",
    sent: (number, to) => `Reminder for ${number} sent to ${to}.`,
  },
};

/**
 * Confirms mailing an invoice to the client's primary contact (T-511, D-099): the invoice itself ("Send by email") or
 * a reminder that it is overdue (T-517). The API picks the address and applies every rule; its refusals (no contact,
 * email not set up, void, not overdue, a reminder too soon) and a mail server failure come back as sentences and show
 * as a toast. The attempt appears in the invoice's Emails history.
 */
export function InvoiceEmailDialog({ invoice, kind, onOpenChange }: { invoice: MailableInvoice | null; kind: InvoiceEmailKind; onOpenChange: (open: boolean) => void }) {
  return (
    <Dialog open={invoice !== null} onOpenChange={onOpenChange}>
      <DialogContent>{invoice && <SendForm key={`${kind}-${invoice.id}`} invoice={invoice} kind={kind} onDone={() => onOpenChange(false)} />}</DialogContent>
    </Dialog>
  );
}

function SendForm({ invoice, kind, onDone }: { invoice: MailableInvoice; kind: InvoiceEmailKind; onDone: () => void }) {
  const send = useEmailInvoice();
  const copy = COPY[kind];

  const onSend = () =>
    send.mutate(
      { invoiceId: invoice.id, kind },
      {
        onSuccess: (row) => {
          toast.success(copy.sent(invoice.number, row.toEmail));
          onDone();
        },
        onError: (error) => {
          toast.error(errorMessage(error));
          onDone();
        },
      },
    );

  return (
    <>
      <DialogHeader>
        <DialogTitle>{copy.title(invoice.number)}</DialogTitle>
        <DialogDescription>{copy.body(invoice.client.name)}</DialogDescription>
      </DialogHeader>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <Button type="button" disabled={send.isPending} onClick={onSend}>
          {send.isPending ? "Sending…" : copy.action}
        </Button>
      </DialogFooter>
    </>
  );
}
