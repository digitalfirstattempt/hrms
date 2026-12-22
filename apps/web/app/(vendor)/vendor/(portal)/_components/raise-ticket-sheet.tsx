"use client";

import { useState } from "react";
import { MAX_PAGE_SIZE, VENDOR_TICKET_DESCRIPTION_MAX, VENDOR_TICKET_KINDS, VENDOR_TICKET_KIND_LABEL, VENDOR_TICKET_SUBJECT_MAX, type VendorTicketKind } from "@fa/shared";
import { toast } from "sonner";
import { Field } from "@/components/patterns/field";
import { Form, FormErrorNote } from "@/components/patterns/form";
import { OptionPicker, useSettledSearch, type PickerOption } from "@/components/patterns/option-picker";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Sheet, SheetBody, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Textarea } from "@/components/ui/textarea";
import { vendorPayoutCode } from "@/lib/codes";
import { formatBusinessDate, kolkataDay } from "@/lib/datetime";
import { formatPaise } from "@/lib/money";
import { payoutDueText } from "@/lib/vendor-payouts";
import { useCurrentVendor } from "@/lib/vendor-session";
import { usePortalPayouts, useRaiseTicket, useSubmissions, type PortalTicket } from "./queries";

const PICKER_ROWS = 8;

/** Raise a ticket about one of the vendor's own candidates or payouts (T-884, D-219). The vendor id never goes in the body. */
export function RaiseTicketSheet({ open, onOpenChange, onRaised }: { open: boolean; onOpenChange: (open: boolean) => void; onRaised: (ticket: PortalTicket) => void }) {
  const { agencyName } = useCurrentVendor();
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent>
        <SheetHeader>
          <SheetTitle>Raise a ticket</SheetTitle>
          <SheetDescription>Tell {agencyName} what looks wrong. You can attach proof once the ticket is raised.</SheetDescription>
        </SheetHeader>
        {open && <RaiseForm onRaised={onRaised} onCancel={() => onOpenChange(false)} />}
      </SheetContent>
    </Sheet>
  );
}

function RaiseForm({ onRaised, onCancel }: { onRaised: (ticket: PortalTicket) => void; onCancel: () => void }) {
  const raise = useRaiseTicket();
  const [kind, setKind] = useState<VendorTicketKind>("PAYOUT");
  const [target, setTarget] = useState<PickerOption | null>(null);
  const [missing, setMissing] = useState<string | undefined>();

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!target) {
      setMissing(kind === "PAYOUT" ? "Choose the payout this is about." : "Choose the candidate this is about.");
      return;
    }
    const data = new FormData(event.currentTarget);
    raise.mutate(
      {
        kind,
        ...(kind === "PAYOUT" ? { payoutId: target.id } : { candidateId: target.id }),
        subject: String(data.get("subject") ?? "").trim(),
        description: String(data.get("description") ?? "").trim(),
      },
      {
        onSuccess: (ticket) => {
          toast.success("Ticket raised.");
          onRaised(ticket);
        },
      },
    );
  };

  return (
    <Form error={raise.error} onSubmit={onSubmit} aria-label="Raise a ticket" className="flex min-h-0 flex-1 flex-col">
      <SheetBody className="gap-4">
        <Field id="ticket-kind" label="About" required>
          <Select
            value={kind}
            onValueChange={(v) => {
              setKind(v as VendorTicketKind);
              setTarget(null);
              setMissing(undefined);
            }}
          >
            <SelectTrigger id="ticket-kind" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {VENDOR_TICKET_KINDS.map((k) => (
                <SelectItem key={k} value={k}>
                  {VENDOR_TICKET_KIND_LABEL[k]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
        {kind === "PAYOUT" ? (
          <PayoutReference key="payout" selected={target} onSelect={(o) => { setTarget(o); setMissing(undefined); }} error={missing} />
        ) : (
          <SubmissionReference key="submission" selected={target} onSelect={(o) => { setTarget(o); setMissing(undefined); }} error={missing} />
        )}
        <Field id="ticket-subject" name="subject" label="Subject" required>
          <Input id="ticket-subject" name="subject" required maxLength={VENDOR_TICKET_SUBJECT_MAX} placeholder="Payout not received" />
        </Field>
        <Field id="ticket-description" name="description" label="What is wrong" required>
          <Textarea id="ticket-description" name="description" required rows={5} maxLength={VENDOR_TICKET_DESCRIPTION_MAX} placeholder="The candidate joined on 3 Nov but the payout is still not paid." />
        </Field>
        <FormErrorNote />
      </SheetBody>
      <SheetFooter>
        <Button type="button" variant="outline" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" disabled={raise.isPending}>
          {raise.isPending ? "Raising…" : "Raise ticket"}
        </Button>
      </SheetFooter>
    </Form>
  );
}

type ReferenceProps = { selected: PickerOption | null; onSelect: (option: PickerOption) => void; error?: string };

function SubmissionReference(props: ReferenceProps) {
  const { typed, setTyped, q } = useSettledSearch();
  const { data, error, isPending } = useSubmissions({ q: q || undefined, page: 1, pageSize: PICKER_ROWS });
  const options = data?.items.map((c) => ({ id: c.id, title: c.name, detail: `Submitted ${formatBusinessDate(kolkataDay(c.submittedAt))}` }));
  return (
    <OptionPicker
      {...props}
      id="ticket-candidate"
      label="Candidate"
      placeholder="Search your candidates by name"
      typed={typed}
      onType={setTyped}
      loadError={error}
      isPending={isPending}
      options={options}
      emptyHint="No candidate of yours matches."
    />
  );
}

/** Payouts have no search route: the picker filters the vendor's latest page by candidate name. */
function PayoutReference(props: ReferenceProps) {
  const { typed, setTyped } = useSettledSearch();
  const { data, error, isPending } = usePortalPayouts({ page: 1, pageSize: MAX_PAGE_SIZE });
  const needle = typed.trim().toLowerCase();
  const options = data?.items
    .filter((p) => !needle || p.candidateName.toLowerCase().includes(needle))
    .slice(0, PICKER_ROWS)
    .map((p) => ({ id: p.id, title: p.candidateName, detail: `${vendorPayoutCode(p.code)} · ${formatPaise(p.amountPaise)} · ${payoutDueText(p)}` }));
  return (
    <OptionPicker
      {...props}
      id="ticket-payout"
      label="Payout"
      placeholder="Search payouts by candidate name"
      typed={typed}
      onType={setTyped}
      loadError={error}
      isPending={isPending}
      options={options}
      emptyHint="No payout matches."
    />
  );
}
