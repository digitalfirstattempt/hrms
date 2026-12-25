"use client";

import { BILLING_DISPUTE_KIND_LABEL, BILLING_DISPUTE_REASON_LABEL, BILLING_DISPUTE_STATUS_LABEL, INVOICE_NOTE_EXCESS_MODE_LABEL, INVOICE_NOTE_KIND_LABEL } from "@fa/shared";
import { LoadError } from "@/components/patterns/load-error";
import { StatusBadge } from "@/components/patterns/status-badge";
import { Skeleton } from "@/components/ui/skeleton";
import { formatBusinessDate, formatDateTime } from "@/lib/datetime";
import { formatPaise } from "@/lib/money";
import { cn } from "@/lib/utils";
import { DISPUTE_TONE } from "./billing-disputes-view";
import { useInvoiceReconciliation } from "./queries";

/**
 * One invoice's reconciliation (T-1171, D-590): what was billed, credited, paid and is still owed, then what was
 * contested, upheld, credited and debited, then the disputes and notes themselves. Every number is the API's; this
 * only prints them.
 */
export function InvoiceReconciliation({ invoiceId }: { invoiceId: string }) {
  const { data, isPending, error } = useInvoiceReconciliation(invoiceId);
  if (error) return <LoadError error={error} compact />;
  if (isPending) return <Skeleton className="h-24" />;
  const empty = data.disputesTotal === 0 && data.notesTotal === 0;
  return (
    <section aria-labelledby="invoice-reconciliation" className="grid grid-cols-[minmax(0,1fr)] gap-3">
      <h3 id="invoice-reconciliation" className="text-overline uppercase text-muted-foreground">
        Reconciliation
      </h3>

      <dl aria-label="What the invoice owes" className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-4 gap-y-1 rounded-md bg-muted px-3 py-2 text-sm">
        <dt className="text-muted-foreground">Billed (with tax)</dt>
        <dd className="tabular text-right">{formatPaise(data.billedPaise)}</dd>
        {data.creditedPaise > 0 && (
          <>
            <dt className="text-muted-foreground">Less credit notes</dt>
            <dd className="tabular text-right">− {formatPaise(data.creditedPaise)}</dd>
          </>
        )}
        {data.paidPaise > 0 && (
          <>
            <dt className="text-muted-foreground">Less paid, withheld, written off or offset</dt>
            <dd className="tabular text-right">− {formatPaise(data.paidPaise)}</dd>
          </>
        )}
        {data.voidedPaise > 0 && (
          <>
            <dt className="text-muted-foreground">Less voided</dt>
            <dd className="tabular text-right">− {formatPaise(data.voidedPaise)}</dd>
          </>
        )}
        <dt className="border-t pt-1 font-medium">Still owed on this invoice (debit notes excluded)</dt>
        <dd className="tabular border-t pt-1 text-right font-semibold">{formatPaise(data.owedPaise)}</dd>
      </dl>
      {data.creditHeldPaise > 0 && <p className="text-xs text-muted-foreground">Credit notes above what was owed: {formatPaise(data.creditHeldPaise)} held as the client&apos;s credit.</p>}
      {data.creditRefundedPaise > 0 && <p className="text-xs text-muted-foreground">Credit notes above what was owed: {formatPaise(data.creditRefundedPaise)} refunded to the client.</p>}
      {data.debitNotesPaise > 0 && (
        <p className="text-xs text-muted-foreground">Debit notes of {formatPaise(data.debitNotesPaise)} are billed on their own and are not in the figure above.</p>
      )}
      {data.debitNotesPaise > 0 && (
        <dl aria-label="What the client owes on debit notes" className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-4 gap-y-1 rounded-md bg-muted px-3 py-2 text-sm">
          <dt className="font-medium">Still owed on debit notes</dt>
          <dd className="tabular text-right font-semibold">{formatPaise(data.debitOwedPaise)}</dd>
        </dl>
      )}

      {empty ? (
        <p className="text-sm text-muted-foreground">No disputes or notes on this invoice.</p>
      ) : (
        <>
          {data.disputesTotal > 0 && (
            <>
              <dl aria-label="Disputes, before tax" className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-4 gap-y-1 rounded-md border px-3 py-2 text-sm">
                <dt className="text-muted-foreground">Contested ({data.disputeCount})</dt>
                <dd className="tabular text-right">{formatPaise(data.contestedPaise)}</dd>
                <dt className="text-muted-foreground">Upheld, no change</dt>
                <dd className="tabular text-right">{formatPaise(data.upheldPaise)}</dd>
                <dt className="text-muted-foreground">Credited by disputes</dt>
                <dd className="tabular text-right">{formatPaise(data.disputeCreditedPaise)}</dd>
                <dt className="text-muted-foreground">Debited by disputes</dt>
                <dd className="tabular text-right">{formatPaise(data.disputeDebitedPaise)}</dd>
                <dt className="text-muted-foreground">
                  Still open ({data.openCount}
                  {data.pendingApprovalCount > 0 ? `, ${data.pendingApprovalCount} waiting for approval` : ""})
                </dt>
                <dd className="tabular text-right">{formatPaise(data.openPaise)}</dd>
              </dl>
              <p className="-mt-1 text-xs text-muted-foreground">Dispute figures are before tax and leave out notes raised on their own. Notes below carry their own tax.</p>
            </>
          )}

          {data.disputes.length > 0 && (
            <div className="grid grid-cols-[minmax(0,1fr)] gap-1.5">
              <h4 className="text-xs font-medium text-muted-foreground">Disputes</h4>
              <ul className="grid grid-cols-[minmax(0,1fr)] gap-1.5">
                {data.disputes.map((dispute) => (
                  <li key={dispute.id} className={cn("grid min-w-0 gap-1 rounded-md border px-3 py-2 text-sm", dispute.status === "WITHDRAWN" && "opacity-60")}>
                    <span className="flex min-w-0 items-start justify-between gap-3">
                      <span className="min-w-0 font-medium">
                        {BILLING_DISPUTE_KIND_LABEL[dispute.kind]} · {BILLING_DISPUTE_REASON_LABEL[dispute.reason]}
                      </span>
                      <span className="tabular shrink-0 font-medium">{formatPaise(dispute.amountPaise)}</span>
                    </span>
                    <span className="break-words text-xs text-muted-foreground">{dispute.description}</span>
                    <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
                      <StatusBadge tone={DISPUTE_TONE[dispute.status]}>{BILLING_DISPUTE_STATUS_LABEL[dispute.status]}</StatusBadge>
                      <span>{formatDateTime(dispute.createdAt)}</span>
                      {dispute.noteNumber && <span className="font-mono">{dispute.noteNumber}</span>}
                    </span>
                  </li>
                ))}
              </ul>
              {data.disputesTotal > data.disputes.length && <p className="text-xs text-muted-foreground">Showing the latest {data.disputes.length} of {data.disputesTotal} disputes.</p>}
            </div>
          )}

          {data.notes.length > 0 && (
            <div className="grid grid-cols-[minmax(0,1fr)] gap-1.5">
              <h4 className="text-xs font-medium text-muted-foreground">Credit and debit notes</h4>
              <ul className="grid grid-cols-[minmax(0,1fr)] gap-1.5">
                {data.notes.map((note) => (
                  <li key={note.id} className="flex min-w-0 items-start justify-between gap-3 rounded-md border px-3 py-2 text-sm">
                    <span className="min-w-0">
                      <span className="block truncate font-mono font-medium">{note.number}</span>
                      <span className="block text-xs text-muted-foreground">
                        {INVOICE_NOTE_KIND_LABEL[note.kind]} · {formatBusinessDate(note.noteDate)} · {note.disputeId ? "raised by a dispute" : "raised on its own"}
                      </span>
                      {note.candidateName && <span className="block text-xs break-words text-muted-foreground">For {note.candidateName}</span>}
                    </span>
                    <span className="shrink-0 text-right">
                      <span className="tabular block font-medium">{formatPaise(note.totalPaise)}</span>
                      {note.excessMode && <span className="block text-xs text-muted-foreground">{formatPaise(note.excessPaise)} {INVOICE_NOTE_EXCESS_MODE_LABEL[note.excessMode].toLowerCase()}</span>}
                      {note.carriedOnNumber && <StatusBadge>Carried on {note.carriedOnNumber}</StatusBadge>}
                      {note.kind === "DEBIT" && !note.carriedOnNumber && <StatusBadge tone={note.paidAt ? "success" : "warning"}>{note.paidAt ? "Paid" : "Unpaid"}</StatusBadge>}
                    </span>
                  </li>
                ))}
              </ul>
              {data.notesTotal > data.notes.length && <p className="text-xs text-muted-foreground">Showing the latest {data.notes.length} of {data.notesTotal} notes.</p>}
            </div>
          )}
        </>
      )}
    </section>
  );
}
