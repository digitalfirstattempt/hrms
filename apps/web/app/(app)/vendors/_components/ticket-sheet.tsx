"use client";

import { useState } from "react";
import { VENDOR_TICKET_KIND_LABEL, VENDOR_TICKET_NOTE_MAX, VENDOR_TICKET_OUTCOMES, VENDOR_TICKET_STATUS_LABEL, type VendorTicketOutcome } from "@fa/shared";
import { toast } from "sonner";
import { DetailList } from "@/components/patterns/detail-list";
import { Field } from "@/components/patterns/field";
import { Form, FormErrorNote } from "@/components/patterns/form";
import { TicketEvidence } from "@/components/patterns/ticket-evidence";
import { TicketSteps } from "@/components/patterns/ticket-steps";
import { VendorTicketStatusBadge } from "@/components/patterns/vendor-ticket-status-badge";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Sheet, SheetBody, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Textarea } from "@/components/ui/textarea";
import { errorMessage } from "@/lib/api/errors";
import { vendorPayoutCode, vendorTicketCode } from "@/lib/codes";
import { formatDateTimeWithYear } from "@/lib/datetime";
import { formatPaise } from "@/lib/money";
import { saveBlob } from "@/lib/save-blob";
import { useCan } from "@/lib/permissions";
import {
  useDownloadVendorTicketEvidence,
  useResolveVendorTicket,
  useReviewVendorTicket,
  useUploadVendorTicketEvidence,
  type VendorTicket,
} from "./queries";

/** One vendor ticket (T-884, D-219 to D-221): the dispute, its evidence and steps, and the actions the API allows (`canAct`). */
export function TicketSheet({ ticket, onOpenChange }: { ticket: VendorTicket | null; onOpenChange: (open: boolean) => void }) {
  return (
    <Sheet open={ticket !== null} onOpenChange={onOpenChange}>
      <SheetContent size="lg">{ticket && <Ticket key={ticket.id} ticket={ticket} />}</SheetContent>
    </Sheet>
  );
}

function Ticket({ ticket }: { ticket: VendorTicket }) {
  const download = useDownloadVendorTicketEvidence();
  const uploadEvidence = useUploadVendorTicketEvidence();
  const mayUpload = useCan("vendor_tickets", "edit");
  return (
    <>
      <SheetHeader>
        <p className="font-mono text-xs text-muted-foreground">{vendorTicketCode(ticket.code)}</p>
        <SheetTitle>{ticket.subject}</SheetTitle>
        <SheetDescription>
          {VENDOR_TICKET_KIND_LABEL[ticket.kind]} ticket from {ticket.vendor.name}, raised {formatDateTimeWithYear(ticket.createdAt)}
        </SheetDescription>
      </SheetHeader>
      <SheetBody>
        <div className="flex flex-wrap items-center gap-2">
          <VendorTicketStatusBadge status={ticket.status} />
        </div>
        <DetailList
          items={[
            ticket.candidate && { label: "Candidate", value: ticket.candidate.name },
            ticket.payout && { label: "Payout", value: vendorPayoutCode(ticket.payout.code), mono: true },
            ticket.payout && { label: "Amount", value: <span className="tabular">{formatPaise(ticket.payout.amountPaise)}</span> },
          ]}
        />
        <section aria-label="What the vendor says" className="grid gap-1">
          <h3 className="text-overline text-muted-foreground uppercase">What the vendor says</h3>
          <p className="text-sm whitespace-pre-wrap">{ticket.description}</p>
        </section>

        <section aria-labelledby="ticket-evidence" className="grid gap-2">
          <h3 id="ticket-evidence" className="text-overline text-muted-foreground uppercase">
            Evidence
          </h3>
          <TicketEvidence
            evidence={ticket.evidence}
            canAdd={mayUpload && ticket.canAct}
            downloading={download.isPending}
            onDownload={(item) =>
              download.mutate({ id: ticket.id, evidenceId: item.id }, { onSuccess: (blob) => saveBlob(blob, item.fileName), onError: (e) => toast.error(errorMessage(e)) })
            }
            upload={{
              mutate: (file, options) => uploadEvidence.mutate({ id: ticket.id, file }, { onSuccess: () => { toast.success("Evidence added."); options.onSuccess(); } }),
              isPending: uploadEvidence.isPending,
              error: uploadEvidence.error,
              reset: uploadEvidence.reset,
            }}
          />
        </section>

        <section aria-labelledby="ticket-history" className="grid gap-2">
          <h3 id="ticket-history" className="text-overline text-muted-foreground uppercase">
            History
          </h3>
          <TicketSteps steps={ticket.steps} />
        </section>

        {ticket.canAct && <Actions ticket={ticket} />}
      </SheetBody>
    </>
  );
}

/** Take into review (OPEN only) and decide. The notes are written for the vendor, who reads them in the portal. */
function Actions({ ticket }: { ticket: VendorTicket }) {
  const mayReview = useCan("vendor_tickets", "edit");
  const mayDecide = useCan("vendor_tickets", "approve");
  const [mode, setMode] = useState<"review" | "decide" | null>(null);
  if (!mayReview && !mayDecide) return null;
  return (
    <section aria-label="Actions" className="grid gap-3">
      {mode === "review" ? (
        <ReviewForm ticket={ticket} onDone={() => setMode(null)} />
      ) : mode === "decide" ? (
        <DecideForm ticket={ticket} onDone={() => setMode(null)} />
      ) : (
        <div className="flex flex-wrap gap-2">
          {mayReview && ticket.status === "OPEN" && (
            <Button type="button" variant="outline" onClick={() => setMode("review")}>
              Take into review
            </Button>
          )}
          {mayDecide && (
            <Button type="button" onClick={() => setMode("decide")}>
              Decide
            </Button>
          )}
        </div>
      )}
    </section>
  );
}

function ReviewForm({ ticket, onDone }: { ticket: VendorTicket; onDone: () => void }) {
  const review = useReviewVendorTicket();
  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const note = String(new FormData(event.currentTarget).get("note") ?? "").trim();
    review.mutate(
      { id: ticket.id, note },
      {
        onSuccess: () => {
          toast.success("Ticket is in review.");
          onDone();
        },
      },
    );
  };
  return (
    <Form error={review.error} onSubmit={onSubmit} aria-label="Take into review" className="grid grid-cols-[minmax(0,1fr)] gap-3 rounded-xl border bg-muted/40 p-3">
      <Field id="review-note" name="note" label="Note to the vendor" hint="Optional. The vendor reads it in the portal.">
        <Textarea id="review-note" name="note" rows={3} maxLength={VENDOR_TICKET_NOTE_MAX} placeholder="We are checking the payment with the bank." />
      </Field>
      <FormErrorNote />
      <div className="flex justify-end gap-2">
        <Button type="button" variant="outline" size="sm" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" size="sm" disabled={review.isPending}>
          {review.isPending ? "Saving…" : "Take into review"}
        </Button>
      </div>
    </Form>
  );
}

function DecideForm({ ticket, onDone }: { ticket: VendorTicket; onDone: () => void }) {
  const resolve = useResolveVendorTicket();
  const [outcome, setOutcome] = useState<VendorTicketOutcome>("RESOLVED");
  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const note = String(new FormData(event.currentTarget).get("note") ?? "").trim();
    resolve.mutate(
      { id: ticket.id, outcome, note },
      {
        onSuccess: () => {
          toast.success(outcome === "RESOLVED" ? "Ticket resolved." : "Ticket rejected.");
          onDone();
        },
      },
    );
  };
  return (
    <Form error={resolve.error} onSubmit={onSubmit} aria-label="Decide ticket" className="grid grid-cols-[minmax(0,1fr)] gap-3 rounded-xl border bg-muted/40 p-3">
      <Field id="outcome" label="Outcome" required>
        <Select value={outcome} onValueChange={(v) => setOutcome(v as VendorTicketOutcome)}>
          <SelectTrigger id="outcome" className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {VENDOR_TICKET_OUTCOMES.map((o) => (
              <SelectItem key={o} value={o}>
                {VENDOR_TICKET_STATUS_LABEL[o]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>
      <Field id="decision-note" name="note" label="Note to the vendor" required hint="The vendor reads this in the portal. A decision is final.">
        <Textarea id="decision-note" name="note" required autoFocus rows={4} maxLength={VENDOR_TICKET_NOTE_MAX} placeholder="Paid on 5 Nov, reference sent to your email." />
      </Field>
      <FormErrorNote />
      <div className="flex justify-end gap-2">
        <Button type="button" variant="outline" size="sm" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" size="sm" disabled={resolve.isPending}>
          {resolve.isPending ? "Saving…" : "Record decision"}
        </Button>
      </div>
    </Form>
  );
}
