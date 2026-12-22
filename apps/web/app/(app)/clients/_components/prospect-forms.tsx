"use client";

import {
  CLIENT_PROSPECT_TEXT_MAX,
  CLIENT_SERVICE_TYPE_LABEL,
  INQUIRY_SOURCE_LABEL,
  INQUIRY_SOURCES,
  PROSPECT_PROPOSAL_DIRECTION_LABEL,
  PROSPECT_PROPOSAL_DIRECTIONS,
  type InquirySource,
} from "@fa/shared";
import { useState } from "react";
import { toast } from "sonner";
import { Field } from "@/components/patterns/field";
import { OptionPicker, useSettledSearch, type PickerOption } from "@/components/patterns/option-picker";
import { Form, FormErrorNote } from "@/components/patterns/form";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Sheet, SheetBody, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Textarea } from "@/components/ui/textarea";
import { contactChanges, contactFieldProblems } from "@/lib/contact-fields";
import { basisPointsToPercentInput, percentInputToBasisPoints } from "@/lib/money";
import { useServiceTypeOptions } from "./service-type-options";
import { useClientSearch, useCreateInquiry, useCreateProspect, useUpdateProspect, type ClientInquiry, type ClientProspect } from "./prospect-queries";

const NONE = "none";

/** A select over a shared list with a "Not set" choice; `null` is not set. */
function OptionalSelect<T extends string>({ id, value, options, labels, onChange, disabled }: { id: string; disabled?: boolean; value: T | null; options: readonly T[]; labels: Record<T, string>; onChange: (value: T | null) => void }) {
  return (
    <Select value={value ?? NONE} disabled={disabled} onValueChange={(v) => onChange(options.find((o) => o === v) ?? null)}>
      <SelectTrigger id={id} className="w-full">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={NONE}>Not set</SelectItem>
        {options.map((o) => (
          <SelectItem key={o} value={o}>
            {labels[o]}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

function SourceSelect({ value, onChange }: { value: InquirySource; onChange: (source: InquirySource) => void }) {
  return (
    <Select value={value} onValueChange={(v) => onChange(INQUIRY_SOURCES.find((s) => s === v) ?? "MANUAL")}>
      <SelectTrigger id="source" className="w-full">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {INQUIRY_SOURCES.map((s) => (
          <SelectItem key={s} value={s}>
            {INQUIRY_SOURCE_LABEL[s]}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

function text(form: FormData, name: string) {
  return String(form.get(name) ?? "").trim();
}

/** Add a prospect (`prospect` null) or edit one, in a centered dialog. */
export function ProspectFormSheet({ prospect, open, onOpenChange }: { prospect: ClientProspect | null; open: boolean; onOpenChange: (open: boolean) => void }) {
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent size="lg">
        <SheetHeader>
          <SheetTitle>{prospect ? "Edit prospect" : "Add prospect"}</SheetTitle>
          <SheetDescription>{prospect ? prospect.company : "A company you hope to win as a client."}</SheetDescription>
        </SheetHeader>
        {open && <ProspectForm key={prospect?.id ?? "new"} prospect={prospect} onDone={() => onOpenChange(false)} />}
      </SheetContent>
    </Sheet>
  );
}

function ProspectForm({ prospect, onDone }: { prospect: ClientProspect | null; onDone: () => void }) {
  const create = useCreateProspect();
  const update = useUpdateProspect();
  const save = prospect ? update : create;
  const [source, setSource] = useState<InquirySource>(prospect?.source ?? "MANUAL");
  const [clientType, setClientType] = useState(prospect?.clientType ?? null);
  const [direction, setDirection] = useState(prospect?.proposalDirection ?? null);
  const [payoutError, setPayoutError] = useState<string | undefined>();
  const [problems, setProblems] = useState<{ phone?: string; email?: string }>({});

  // The client's own record keeps these once the prospect is converted, and the API refuses a change (T-2507).
  const converted = prospect?.clientId != null;
  const serviceTypes = useServiceTypeOptions(prospect?.clientType);

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const payoutText = text(form, "proposedPayout");
    const proposedPayoutBp = payoutText ? percentInputToBasisPoints(payoutText) : null;
    const payoutWrong = payoutText !== "" && (proposedPayoutBp === null || proposedPayoutBp > 10000);
    setPayoutError(payoutWrong ? "Enter a percent from 0 to 100, with at most two decimals." : undefined);
    // The shared email and Indian mobile rules the API checks (T-2441a, D-22441); on edit an unchanged value is neither
    // checked nor sent, so a value saved before the rule never blocks the save.
    const values = { phone: text(form, "phone"), email: text(form, "email") };
    const saved = prospect ? { phone: prospect.phone, email: prospect.email } : undefined;
    const found = contactFieldProblems(values, saved);
    setProblems(found);
    if (payoutWrong || found.phone || found.email) return;
    const company = text(form, "company");
    const companyFields = { industry: text(form, "industry") || null, location: text(form, "location") || null, clientType };
    const body = {
      contactName: text(form, "contactName") || null,
      ...contactChanges(values, saved),
      source,
      notes: text(form, "notes") || null,
      proposedPayoutBp,
      replacementRemarks: text(form, "replacementRemarks") || null,
      proposalDirection: direction,
      followUpDate: text(form, "followUpDate") || null,
    };
    const onSuccess = (saved: ClientProspect) => {
      toast.success(prospect ? `${saved.company} updated.` : `${saved.company} added.`);
      onDone();
    };
    if (prospect) update.mutate({ id: prospect.id, body: converted ? body : { ...body, company, ...companyFields } }, { onSuccess });
    else create.mutate({ ...body, company, ...companyFields }, { onSuccess });
  };

  return (
    <Form error={save.error} className="flex min-h-0 flex-1 flex-col" onSubmit={onSubmit}>
      <SheetBody className="gap-4">
        <Field id="company" label="Company" required hint={converted ? "Now a client: change the company, industry, location and client type on the client." : undefined}>
          <Input id="company" name="company" required disabled={converted} maxLength={160} defaultValue={prospect?.company} placeholder="Deepa Textiles Pvt Ltd" autoComplete="off" />
        </Field>
        <div className="grid grid-cols-[minmax(0,1fr)] gap-4 sm:grid-cols-2">
          <Field id="contactName" label="Contact person">
            <Input id="contactName" name="contactName" maxLength={120} defaultValue={prospect?.contactName ?? ""} placeholder="Deepa" autoComplete="off" />
          </Field>
          <Field id="source" label="Source" required>
            <SourceSelect value={source} onChange={setSource} />
          </Field>
          <Field id="email" label="Email" error={problems.email ?? null}>
            <Input id="email" name="email" type="email" maxLength={254} defaultValue={prospect?.email ?? ""} autoComplete="off" />
          </Field>
          <Field id="phone" label="Mobile number" error={problems.phone ?? null}>
            <Input id="phone" name="phone" type="tel" maxLength={20} defaultValue={prospect?.phone ?? ""} placeholder="98765 43210" autoComplete="off" className="font-mono" />
          </Field>
          <Field id="industry" label="Industry">
            <Input id="industry" name="industry" disabled={converted} maxLength={80} defaultValue={prospect?.industry ?? ""} placeholder="BFSI" autoComplete="off" />
          </Field>
          <Field id="location" label="Location">
            <Input id="location" name="location" disabled={converted} maxLength={80} defaultValue={prospect?.location ?? ""} placeholder="Pune" autoComplete="off" />
          </Field>
        </div>
        <Field id="notes" label="Notes">
          <Textarea id="notes" name="notes" maxLength={CLIENT_PROSPECT_TEXT_MAX} rows={4} defaultValue={prospect?.notes ?? ""} />
        </Field>
        <h3 className="text-sm font-semibold">Proposal</h3>
        <div className="grid grid-cols-[minmax(0,1fr)] gap-4 sm:grid-cols-2">
          <Field id="clientType" label="Client type">
            <OptionalSelect id="clientType" value={clientType} options={serviceTypes} disabled={converted} labels={CLIENT_SERVICE_TYPE_LABEL} onChange={setClientType} />
          </Field>
          <Field id="proposalDirection" label="Proposal">
            <OptionalSelect id="proposalDirection" value={direction} options={PROSPECT_PROPOSAL_DIRECTIONS} labels={PROSPECT_PROPOSAL_DIRECTION_LABEL} onChange={setDirection} />
          </Field>
          <Field id="proposedPayout" label="Proposed payout (% of CTC)" error={payoutError}>
            <Input id="proposedPayout" name="proposedPayout" inputMode="decimal" maxLength={6} defaultValue={prospect?.proposedPayoutBp != null ? basisPointsToPercentInput(prospect.proposedPayoutBp) : ""} placeholder="8.33" autoComplete="off" className="tabular" />
          </Field>
          <Field id="followUpDate" label="Follow-up date">
            <Input id="followUpDate" name="followUpDate" type="date" defaultValue={prospect?.followUpDate ?? ""} />
          </Field>
        </div>
        <Field id="replacementRemarks" label="Replacement remarks">
          <Textarea id="replacementRemarks" name="replacementRemarks" maxLength={CLIENT_PROSPECT_TEXT_MAX} rows={2} defaultValue={prospect?.replacementRemarks ?? ""} placeholder="90 days free replacement" />
        </Field>
        <FormErrorNote />
      </SheetBody>
      <SheetFooter>
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" disabled={save.isPending}>
          {save.isPending ? "Saving…" : prospect ? "Save changes" : "Add prospect"}
        </Button>
      </SheetFooter>
    </Form>
  );
}

/** Log a client inquiry as received; the API routes it by its source's rule and opens a prospect. */
export function InquiryFormSheet({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent>
        <SheetHeader>
          <SheetTitle>Log inquiry</SheetTitle>
          <SheetDescription>It goes to the person set for its client or its source, and starts a prospect.</SheetDescription>
        </SheetHeader>
        {open && <InquiryForm onDone={() => onOpenChange(false)} />}
      </SheetContent>
    </Sheet>
  );
}

function InquiryForm({ onDone }: { onDone: () => void }) {
  const create = useCreateInquiry();
  const [source, setSource] = useState<InquirySource>("WEBSITE");
  const search = useSettledSearch();
  const clients = useClientSearch(search.q, true);
  const [client, setClient] = useState<PickerOption | null>(null);
  const [problems, setProblems] = useState<{ phone?: string; email?: string }>({});

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const found = contactFieldProblems({ phone: text(form, "phone"), email: text(form, "email") });
    setProblems(found);
    if (found.phone || found.email) return;
    create.mutate(
      {
        source,
        name: text(form, "name"),
        company: text(form, "company") || null,
        email: text(form, "email") || null,
        phone: text(form, "phone") || null,
        message: text(form, "message"),
        clientId: client?.id ?? null,
      },
      {
        onSuccess: (saved: ClientInquiry) => {
          toast.success(`Inquiry routed to ${saved.assignee.name}.`);
          onDone();
        },
      },
    );
  };

  return (
    <Form error={create.error} className="flex min-h-0 flex-1 flex-col" onSubmit={onSubmit}>
      <SheetBody className="gap-4">
        <Field id="source" label="Source" required>
          <SourceSelect value={source} onChange={setSource} />
        </Field>
        <Field id="name" label="Name" required>
          <Input id="name" name="name" required maxLength={120} placeholder="Deepa" autoComplete="off" />
        </Field>
        <Field id="company" label="Company">
          <Input id="company" name="company" maxLength={160} autoComplete="off" />
        </Field>
        <div className="grid grid-cols-[minmax(0,1fr)] gap-4 sm:grid-cols-2">
          <Field id="email" label="Email" error={problems.email ?? null}>
            <Input id="email" name="email" type="email" maxLength={254} autoComplete="off" />
          </Field>
          <Field id="phone" label="Mobile number" error={problems.phone ?? null}>
            <Input id="phone" name="phone" type="tel" maxLength={20} autoComplete="off" className="font-mono" />
          </Field>
        </div>
        <Field id="message" label="Message" required>
          <Textarea id="message" name="message" required maxLength={CLIENT_PROSPECT_TEXT_MAX} rows={5} />
        </Field>
        <OptionPicker
          id="clientId"
          label="About an existing client"
          placeholder="Search your clients"
          required={false}
          selected={client}
          onSelect={(option) => setClient(client?.id === option.id ? null : option)}
          typed={search.typed}
          onType={search.setTyped}
          loadError={clients.error}
          isPending={clients.isPending}
          options={clients.data?.items.map((c) => ({ id: c.id, title: c.name, detail: c.city ?? "No city" }))}
          emptyHint="No client matches."
        />
        <FormErrorNote />
      </SheetBody>
      <SheetFooter>
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" disabled={create.isPending}>
          {create.isPending ? "Saving…" : "Log inquiry"}
        </Button>
      </SheetFooter>
    </Form>
  );
}
