"use client";

import { INVOICE_EMAIL_KIND_LABEL, INVOICE_EMAIL_STATUS_LABEL, PAYMENT_METHOD_LABEL, type InvoiceEmailKind } from "@fa/shared";
import { Ban, BellRing, Download, Mail, Wallet } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { DetailList } from "@/components/patterns/detail-list";
import { Sheet, SheetBody, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { errorMessage } from "@/lib/api/errors";
import { formatBusinessDate, formatDateTime, formatMonth } from "@/lib/datetime";
import { formatPaise } from "@/lib/money";
import { paymentCode } from "@/lib/codes";
import { cn } from "@/lib/utils";
import { InvoiceEmailDialog } from "@/components/patterns/invoice-email-dialog";
import { InvoiceStandingBadge } from "@/components/patterns/invoice-standing-badge";
import { LoadError } from "@/components/patterns/load-error";
import { StatusBadge } from "@/components/patterns/status-badge";
import { InvoiceReconciliation } from "./invoice-reconciliation";
import { EMAILS_SHOWN, useDownloadInvoice, useInvoice, useInvoiceEmails, useInvoicePayments, type Invoice } from "./queries";
import { replacementBilledText } from "./replacement-billing";

/** One invoice in a dialog: amounts with the GST split, the billed joinings, and (for the Owner and Accounts) void. */
export function InvoiceDetailSheet({
  id,
  canWrite,
  onOpenChange,
  onVoid,
}: {
  id: string | null;
  canWrite: boolean;
  onOpenChange: (open: boolean) => void;
  onVoid: (invoice: Invoice) => void;
}) {
  return (
    <Sheet open={id !== null} onOpenChange={onOpenChange}>
      <SheetContent size="lg">
        {id && <InvoiceDetail key={id} id={id} canWrite={canWrite} onVoid={onVoid} />}
      </SheetContent>
    </Sheet>
  );
}

function InvoiceDetail({ id, canWrite, onVoid }: { id: string; canWrite: boolean; onVoid: (invoice: Invoice) => void }) {
  const { data: invoice, isPending, error } = useInvoice(id);
  if (error) {
    return (
      <>
        <SheetHeader>
          <SheetTitle>Invoice</SheetTitle>
          <SheetDescription className="sr-only">The invoice could not be loaded.</SheetDescription>
        </SheetHeader>
        <SheetBody>
          <LoadError error={error} compact />
        </SheetBody>
      </>
    );
  }
  if (isPending) {
    return (
      <>
        <SheetHeader>
          <SheetTitle>Invoice</SheetTitle>
          <SheetDescription className="sr-only">Loading the invoice.</SheetDescription>
        </SheetHeader>
        <SheetBody className="gap-3">
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-8" />
          ))}
        </SheetBody>
      </>
    );
  }
  return <InvoiceBody invoice={invoice} canWrite={canWrite} onVoid={onVoid} />;
}

function InvoiceBody({ invoice, canWrite, onVoid }: { invoice: Invoice; canWrite: boolean; onVoid: (invoice: Invoice) => void }) {
  const download = useDownloadInvoice();
  const [emailing, setEmailing] = useState<InvoiceEmailKind | null>(null);
  // Each half of the tax is shown at half the rate: CGST 9% and SGST 9% for an 18% invoice.
  const halfRate = invoice.gstRatePercent / 2;
  /** Settled without money or TDS: credit notes, write-offs and deposit offsets. */
  const otherSettledPaise = invoice.settledPaise - invoice.receivedPaise - invoice.tdsPaise;
  return (
    <>
      <SheetHeader>
        <p className="font-mono text-xs text-muted-foreground">{invoice.number}</p>
        <SheetTitle>{invoice.client.name}</SheetTitle>
        <SheetDescription>
          Invoiced {formatBusinessDate(invoice.invoiceDate)} · due {formatBusinessDate(invoice.dueDate)}
        </SheetDescription>
      </SheetHeader>
      <SheetBody className="gap-5">
        <div className="flex items-center justify-between gap-3">
          <p className="tabular text-2xl font-semibold tracking-tight">{formatPaise(invoice.totalPaise)}</p>
          <span className="flex flex-wrap items-center justify-end gap-2">
            {invoice.kind === "STAFFING" && invoice.billingMonth && <StatusBadge>Staffing · {formatMonth(invoice.billingMonth.slice(0, 7))}</StatusBadge>}
            {invoice.site && <StatusBadge>{invoice.site}</StatusBadge>}
            {invoice.costCentre && <StatusBadge>Cost centre {invoice.costCentre}</StatusBadge>}
            <InvoiceStandingBadge standing={invoice.standing} />
          </span>
        </div>

        <section aria-label="Amounts" className="rounded-lg border bg-muted/50 px-4 py-3 text-sm">
          <dl className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-6 gap-y-1.5">
            <dt className="text-muted-foreground">Subtotal</dt>
            <dd className="tabular text-right">{formatPaise(invoice.subtotalPaise)}</dd>
            {invoice.exemptPaise > 0 && (
              <>
                <dt className="text-muted-foreground">Pure-agent reimbursement, no GST</dt>
                <dd className="tabular text-right">{formatPaise(invoice.exemptPaise)}</dd>
                <dt className="text-muted-foreground">Taxable value</dt>
                <dd className="tabular text-right">{formatPaise(invoice.subtotalPaise - invoice.exemptPaise)}</dd>
              </>
            )}
            {invoice.interState ? (
              <>
                <dt className="text-muted-foreground">IGST {invoice.gstRatePercent}%</dt>
                <dd className="tabular text-right">{formatPaise(invoice.igstPaise)}</dd>
              </>
            ) : (
              <>
                <dt className="text-muted-foreground">CGST {halfRate}%</dt>
                <dd className="tabular text-right">{formatPaise(invoice.cgstPaise)}</dd>
                <dt className="text-muted-foreground">SGST {halfRate}%</dt>
                <dd className="tabular text-right">{formatPaise(invoice.sgstPaise)}</dd>
              </>
            )}
            {invoice.taxStatement && (
              <dd className="col-span-2 border-t pt-1.5 text-xs text-muted-foreground">{invoice.taxStatement}</dd>
            )}
            <dt className="border-t pt-1.5 font-medium">Total</dt>
            <dd className="tabular -ml-6 border-t pt-1.5 pl-6 text-right font-semibold">{formatPaise(invoice.totalPaise)}</dd>
            {invoice.settledPaise > 0 && (
              <>
                <dt className="text-muted-foreground">Received</dt>
                <dd className="tabular text-right">{formatPaise(invoice.receivedPaise)}</dd>
                {invoice.tdsPaise > 0 && (
                  <>
                    <dt className="text-muted-foreground">TDS withheld</dt>
                    <dd className="tabular text-right">{formatPaise(invoice.tdsPaise)}</dd>
                  </>
                )}
                {otherSettledPaise > 0 && (
                  <>
                    <dt className="text-muted-foreground">Credited, written off or offset</dt>
                    <dd className="tabular text-right">{formatPaise(otherSettledPaise)}</dd>
                  </>
                )}
              </>
            )}
            <dt className="text-muted-foreground">Outstanding</dt>
            <dd className="tabular text-right font-medium">{formatPaise(invoice.outstandingPaise)}</dd>
            {invoice.debitOwedPaise > 0 && (
              <>
                <dt className="text-muted-foreground">Unpaid debit note</dt>
                <dd className="tabular text-right font-medium">{formatPaise(invoice.debitOwedPaise)}</dd>
              </>
            )}
          </dl>
        </section>

        <section aria-labelledby="invoice-lines" className="grid grid-cols-[minmax(0,1fr)] gap-2">
          <h3 id="invoice-lines" className="text-overline uppercase text-muted-foreground">
            {invoice.kind === "STAFFING" ? "Billed staffing" : "Billed candidates"}
          </h3>
          <ul className="grid grid-cols-[minmax(0,1fr)] gap-1.5">
            {invoice.lines.map((line) => (
              <li key={line.id} className="flex min-w-0 items-start justify-between gap-3 rounded-md border px-3 py-2 text-sm">
                <span className="min-w-0">
                  <span className="block truncate font-medium">{line.candidateName}</span>
                  <span className="block truncate text-xs text-muted-foreground">
                    {line.lineKind ? line.requirementTitle : `${line.requirementTitle} · ${line.submissionId ? "selected" : "joined"} ${formatBusinessDate(line.selectedOn ?? line.joiningDate)}`}
                    {(line.sacCode ?? invoice.statutory.sacCode) && ` · HSN/SAC ${line.sacCode ?? invoice.statutory.sacCode}`}
                  </span>
                  {line.replacementBilling && <span className="block text-xs break-words text-warning">{replacementBilledText(line.replacementBilling)} (confirmed)</span>}
                </span>
                <span className="tabular shrink-0 font-medium">{formatPaise(line.feePaise)}</span>
              </li>
            ))}
          </ul>
        </section>

        <PaymentList invoiceId={invoice.id} />

        <InvoiceReconciliation invoiceId={invoice.id} />

        {canWrite && <EmailList invoiceId={invoice.id} />}

        <DetailList
          items={[
            { label: "Client GSTIN", value: invoice.clientGstin, mono: true },
            { label: "Our GSTIN", value: invoice.companyGstin, mono: true },
            invoice.statutory.placeOfSupply ? { label: "Place of supply", value: `${invoice.statutory.placeOfSupply} · ${invoice.interState ? "IGST" : "CGST + SGST"}` } : null,
            { label: "Raised by", value: invoice.createdBy.name },
            invoice.notes ? { label: "Notes", value: invoice.notes, wide: true } : null,
          ]}
        />

        {invoice.eligibilityOverride && (
          <section aria-label="Eligibility override" className="rounded-md bg-warning-soft px-3 py-2 text-sm">
            <p className="font-medium">Raised past eligibility checks by {invoice.eligibilityOverride.overriddenBy.name}</p>
            <p className="text-xs text-muted-foreground">{formatDateTime(invoice.eligibilityOverride.overriddenAt)}</p>
            <p className="mt-1 break-words">“{invoice.eligibilityOverride.reason}”</p>
            <ul className="mt-1 grid gap-0.5 text-xs">
              {invoice.eligibilityOverride.failures.map((failure) => (
                <li key={failure.message} className="break-words">
                  {failure.message}
                </li>
              ))}
            </ul>
          </section>
        )}

        {invoice.voided && (
          <section aria-label="Void" className="rounded-md bg-danger-soft px-3 py-2 text-sm text-danger">
            <p className="font-medium">Voided by {invoice.voided.voidedBy.name}</p>
            <p className="text-xs">{formatDateTime(invoice.voided.voidedAt)}</p>
            <p className="mt-1 break-words">“{invoice.voided.reason}”</p>
          </section>
        )}
      </SheetBody>
      <SheetFooter className="sm:flex-wrap">
        <Button type="button" variant="outline" onClick={() => download.mutate(invoice, { onError: (err) => toast.error(errorMessage(err)) })} disabled={download.isPending}>
          <Download /> {download.isPending ? "Preparing…" : "Download PDF"}
        </Button>
        {canWrite && invoice.status === "ISSUED" && (
          <>
            <Button type="button" variant="outline" onClick={() => setEmailing("INVOICE")}>
              <Mail /> Send by email
            </Button>
            {invoice.standing === "OVERDUE" && (
              <Button type="button" variant="outline" onClick={() => setEmailing("REMINDER")}>
                <BellRing /> Send reminder
              </Button>
            )}
            <Button type="button" variant="outline" onClick={() => onVoid(invoice)} disabled={invoice.settledPaise > 0} title={invoice.settledPaise > 0 ? "Reverse its payments first" : undefined}>
              <Ban /> Void invoice
            </Button>
            {invoice.outstandingPaise > 0 && (
              <Button asChild>
                <Link href={`/payments?record=${invoice.id}`}>
                  <Wallet /> Record payment
                </Link>
              </Button>
            )}
          </>
        )}
      </SheetFooter>
      <InvoiceEmailDialog invoice={emailing ? invoice : null} kind={emailing ?? "INVOICE"} onOpenChange={(open) => !open && setEmailing(null)} />
    </>
  );
}

/** What was paid against the invoice, latest first, with reversed payments marked. Reversing is on the Payments page. */
function PaymentList({ invoiceId }: { invoiceId: string }) {
  const { data, isPending, error } = useInvoicePayments(invoiceId);
  if (error) {
    return (
      <LoadError error={error} compact />
    );
  }
  if (isPending || data.items.length === 0) return null;
  return (
    <section aria-labelledby="invoice-payments" className="grid grid-cols-[minmax(0,1fr)] gap-2">
      <h3 id="invoice-payments" className="text-overline uppercase text-muted-foreground">
        Payments
      </h3>
      <ul className="grid grid-cols-[minmax(0,1fr)] gap-1.5">
        {data.items.map((payment) => (
          <li key={payment.id} className={cn("flex min-w-0 items-start justify-between gap-3 rounded-md border px-3 py-2 text-sm", payment.reversed && "opacity-60")}>
            <span className="min-w-0">
              <span className="block truncate font-medium">
                <span className="font-mono">{paymentCode(payment.code)}</span> · {PAYMENT_METHOD_LABEL[payment.method]}
              </span>
              <span className="block truncate text-xs text-muted-foreground">
                {formatBusinessDate(payment.receivedOn)}
                {payment.reference ? ` · ${payment.reference}` : ""}
                {payment.tdsPaise > 0 ? ` · TDS ${formatPaise(payment.tdsPaise)}` : ""}
              </span>
              {payment.reversed && <span className="block text-xs text-danger">Reversed: {payment.reversed.reason}</span>}
            </span>
            <span className={cn("tabular shrink-0 font-medium", payment.reversed && "line-through")}>{formatPaise(payment.amountPaise)}</span>
          </li>
        ))}
      </ul>
      {data.total > data.items.length && <p className="text-xs text-muted-foreground">Showing the latest {data.items.length} of {data.total}. The Payments page lists them all.</p>}
    </section>
  );
}

/** Every attempt to email the invoice to the client, latest first: who, when, to which address, and whether the mail server accepted it (it does not say the client received it). Owner and Accounts only. */
function EmailList({ invoiceId }: { invoiceId: string }) {
  const { data, isPending, error } = useInvoiceEmails(invoiceId, true);
  if (error) {
    return <LoadError error={error} compact />;
  }
  if (isPending || data.items.length === 0) return null;
  return (
    <section aria-labelledby="invoice-emails" className="grid grid-cols-[minmax(0,1fr)] gap-2">
      <h3 id="invoice-emails" className="text-overline uppercase text-muted-foreground">
        Emails
      </h3>
      <ul className="grid grid-cols-[minmax(0,1fr)] gap-1.5">
        {data.items.map((mail) => (
          <li key={mail.id} className="flex min-w-0 items-start justify-between gap-3 rounded-md border px-3 py-2 text-sm">
            <span className="min-w-0">
              <span className="block truncate font-medium">{mail.toEmail}</span>
              <span className="block truncate text-xs text-muted-foreground">
                {INVOICE_EMAIL_KIND_LABEL[mail.kind]} · {mail.sentBy.name} · {formatDateTime(mail.createdAt)}
              </span>
              {mail.error && <span className="block break-words text-xs text-danger">{mail.error}</span>}
            </span>
            <StatusBadge tone={mail.status === "SENT" ? "success" : "danger"}>{INVOICE_EMAIL_STATUS_LABEL[mail.status]}</StatusBadge>
          </li>
        ))}
      </ul>
      {data.total > data.items.length && <p className="text-xs text-muted-foreground">Showing the latest {EMAILS_SHOWN} of {data.total}.</p>}
    </section>
  );
}
