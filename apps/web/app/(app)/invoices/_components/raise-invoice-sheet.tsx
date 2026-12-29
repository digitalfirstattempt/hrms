"use client";

import { GST_STATES, MAX_INVOICE_LINES, REPLACEMENT_ALREADY_BILLED } from "@fa/shared";
import { FilePen, FileText } from "lucide-react";
import { useDeferredValue, useRef, useState } from "react";
import { toast } from "sonner";
import { Field } from "@/components/patterns/field";
import { Form, FormErrorNote } from "@/components/patterns/form";
import { Pager } from "@/components/patterns/pager";
import { ErrorNote } from "@/components/patterns/error-note";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Sheet, SheetBody, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Textarea } from "@/components/ui/textarea";
import { ApiError, errorMessage } from "@/lib/api/errors";
import { formatBusinessDate, todayInIndia } from "@/lib/datetime";
import { formatPaise } from "@/lib/money";
import { useClampPage } from "@/lib/pagination";
import { cn } from "@/lib/utils";
import { useCan } from "@/lib/permissions";
import { ConfirmReplacementBilling } from "./confirm-replacement-billing";
import { EligibilityPanel } from "./eligibility-panel";
import { useBillableJoinings, useCreateInvoiceDraft, useInvoiceEligibility, useRaiseInvoice, type BillableJoining, type EligibilityBody, type Invoice } from "./queries";
import { openReplacementCaseText, replacementBilledText } from "./replacement-billing";

const PAGE_SIZE = 8;

/** The placement the sheet opens with ticked: its joining id, and the candidate's name to narrow the list to it. */
export type RaisePrefill = { submissionId: string; candidate: string };

/**
 * "Raise invoice" (T-501, D-038, T-513, D-052): tick the joined candidates (client billed per joining) or
 * selected candidates (client billed per selection) to bill; they all belong to one client, so the first
 * one ticked narrows the list to that client. The API picks the fee for each, adds 18% GST and splits it;
 * the sheet only adds up the fees. Opens the new invoice when it is raised.
 */
export function RaiseInvoiceSheet({
  open,
  onOpenChange,
  settingsMissing,
  onRaised,
  prefill = null,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** True when First Attempt's GSTIN is not set yet: the API would refuse, so say so first. */
  settingsMissing: boolean;
  onRaised: (invoice: Invoice) => void;
  /** A placement to tick when the sheet opens (the billing-due "Create invoice" action, T-1736). */
  prefill?: RaisePrefill | null;
}) {
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent size="xl">
        <SheetHeader>
          <SheetTitle>Raise invoice</SheetTitle>
          <SheetDescription>
            Choose the candidates to bill: joined ones, or selected ones for a client billed per selection. One invoice bills one client; the fee comes from the requirement, else the client.
          </SheetDescription>
        </SheetHeader>
        {open && <RaiseForm settingsMissing={settingsMissing} prefill={prefill} onDone={() => onOpenChange(false)} onRaised={onRaised} />}
      </SheetContent>
    </Sheet>
  );
}

function RaiseForm({ settingsMissing, prefill, onDone, onRaised }: { settingsMissing: boolean; prefill: RaisePrefill | null; onDone: () => void; onRaised: (invoice: Invoice) => void }) {
  const raise = useRaiseInvoice();
  const saveDraft = useCreateInvoiceDraft();
  const canDraft = useCan("invoice_drafts", "create");
  const [text, setText] = useState(prefill?.candidate ?? "");
  const q = useDeferredValue(text.trim());
  const [page, setPage] = useState(1);
  /** The ticked joinings, kept across pages and searches. */
  const [picked, setPicked] = useState<Record<string, BillableJoining>>({});
  const pickedList = Object.values(picked);
  const first = pickedList[0];
  const client = first ? { ...first.client, feeModel: first.feeModel } : undefined;
  const { data, isPending, error } = useBillableJoinings({ q: q || undefined, clientId: client?.id, page, pageSize: PAGE_SIZE }, true);
  useClampPage(data, setPage);

  // Tick the prefilled placement once, as soon as the list shows it (state adjusted during render, no effect).
  const [prefilled, setPrefilled] = useState(false);
  const prefillMatch = !prefilled && prefill && data ? data.items.find((item) => item.submissionId === prefill.submissionId) : undefined;
  if (prefillMatch) {
    setPrefilled(true);
    if (prefillMatch.blockedReason === null) setPicked((current) => ({ ...current, [prefillMatch.submissionId]: prefillMatch }));
  }

  /** The Owner's reason to bill past soft eligibility failures (T-855, D-241). */
  const [overrideReason, setOverrideReason] = useState("");
  /** The place of supply chosen for the invoice (T-1908); "client" = the state of the client GSTIN. */
  const [supplyState, setSupplyState] = useState("client");
  const eligibilityBody: EligibilityBody | null = client && pickedList.length > 0
    ? {
        clientId: client.id,
        ...(client.feeModel === "PER_SELECTION"
          ? { submissionIds: pickedList.map((joining) => joining.submissionId) }
          : { joiningIds: pickedList.flatMap((joining) => (joining.joiningId ? [joining.joiningId] : [])) }),
      }
    : null;
  const eligibility = useInvoiceEligibility(eligibilityBody).data;
  const eligibilityOk = Boolean(eligibility) && !eligibility?.blocked && (!eligibility?.needsOverride || (eligibility.canOverride && overrideReason.trim() !== ""));

  /** The raiser's confirmation to bill a replacement whose original is billed already (T-2506); off again on any change of candidates. */
  const [confirmReplacement, setConfirmReplacement] = useState(false);
  const replacementLines = pickedList.flatMap((joining) => (joining.replacementBilling ? [`${joining.candidate.name}: ${replacementBilledText(joining.replacementBilling)}.`] : []));
  // The API may know of a replacement linked after the list was read: its refusal asks for the same confirmation.
  const [confirmAsked, setConfirmAsked] = useState(false);
  const needsConfirm = replacementLines.length > 0 || confirmAsked;
  const selectionChanged = () => {
    setConfirmReplacement(false);
    setConfirmAsked(false);
    raise.reset();
    setPage(1);
  };

  const subtotal = pickedList.reduce((sum, joining) => sum + (joining.feePaise ?? 0), 0);
  const full = pickedList.length >= MAX_INVOICE_LINES;

  const toggle = (joining: BillableJoining) => {
    selectionChanged();
    setPicked((current) => {
      const next = { ...current };
      if (next[joining.submissionId]) delete next[joining.submissionId];
      else next[joining.submissionId] = joining;
      return next;
    });
  };

  /** Set while "Save as draft" submits. That button is not a submit button, so Enter in a field raises, never drafts. */
  const asDraft = useRef(false);
  const submitDraft = (event: React.MouseEvent<HTMLButtonElement>) => {
    asDraft.current = true;
    event.currentTarget.form?.requestSubmit();
    asDraft.current = false;
  };

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!client || !eligibilityBody) return;
    const form = new FormData(event.currentTarget);
    const value = (name: string) => String(form.get(name) ?? "").trim();
    if (asDraft.current) {
      // A draft keeps the choice for approval; the eligibility check runs again when it is issued (D-252).
      saveDraft.mutate(
        { ...eligibilityBody, invoiceDate: value("invoiceDate") || null, dueDate: value("dueDate") || null, notes: value("notes") || null },
        {
          onSuccess: () => {
            toast.success(`Draft saved for ${client.name}. Submit it from Drafts.`);
            onDone();
          },
        },
      );
      return;
    }
    raise.mutate(
      {
        // A client is billed one way, so the ticked ones are all joinings or all selections.
        ...eligibilityBody,
        overrideReason: eligibility?.needsOverride ? overrideReason.trim() : null,
        confirmReplacementBilling: needsConfirm ? confirmReplacement : undefined,
        placeOfSupplyCode: GST_STATES.find((state) => state.code === supplyState)?.code,
        invoiceDate: value("invoiceDate") || null,
        dueDate: value("dueDate") || null,
        notes: value("notes") || null,
      },
      {
        onSuccess: (invoice) => {
          toast.success(`${invoice.number} raised for ${invoice.client.name}.`);
          onRaised(invoice);
          onDone();
        },
        onError: (error) => {
          if (error instanceof ApiError && error.code === REPLACEMENT_ALREADY_BILLED) setConfirmAsked(true);
        },
      },
    );
  };

  return (
    <Form error={raise.error ?? saveDraft.error} className="flex min-h-0 flex-1 flex-col" onSubmit={onSubmit}>
      <SheetBody className="gap-4">
        {settingsMissing && (
          <ErrorNote tone="warning">
            Your agency&apos;s GSTIN and state are not set yet. The Owner sets them under Company GST before an invoice can be raised.
          </ErrorNote>
        )}
        <section aria-labelledby="billable-heading" className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-2">
          <div className="flex items-center justify-between gap-2">
            <h3 id="billable-heading" className="text-overline uppercase text-muted-foreground">
              Ready to invoice
            </h3>
            {client && (
              <Button type="button" variant="ghost" size="sm" onClick={() => { setPicked({}); selectionChanged(); }}>
                Clear selection
              </Button>
            )}
          </div>
          <Input
            type="search"
            value={text}
            onChange={(event) => {
              setText(event.target.value);
              setPage(1);
            }}
            placeholder={client ? `Search ${client.name}` : "Search candidate, job or client"}
            aria-label="Search candidates to bill"
            autoComplete="off"
          />
          {client && (
            <p className="text-xs text-muted-foreground">
              Showing {client.name} only. Clear the selection to bill another client.
            </p>
          )}
          {error ? (
            <ErrorNote variant="plain" size="xs">
              {errorMessage(error)}
            </ErrorNote>
          ) : isPending ? (
            <p className="text-xs text-muted-foreground">Loading…</p>
          ) : data.items.length === 0 ? (
            <p className="rounded-md border border-dashed px-3 py-4 text-sm text-muted-foreground">
              Nothing to invoice{q ? " for this search" : ""}. A candidate appears here once they are marked Joined (Selected, for a client billed per selection) and the client&apos;s billing days have passed.
            </p>
          ) : (
            <>
              <ul className="grid grid-cols-[minmax(0,1fr)] gap-1.5" aria-label="Candidates ready to invoice">
                {data.items.map((joining) => {
                  const checked = Boolean(picked[joining.submissionId]);
                  const blocked = joining.blockedReason !== null;
                  const disabled = blocked || (!checked && full);
                  return (
                    <li key={joining.submissionId}>
                      <label
                        className={cn(
                          "flex min-w-0 items-start gap-3 rounded-md border px-3 py-2 text-sm",
                          checked ? "border-primary bg-primary-soft" : disabled ? "opacity-60" : "cursor-pointer hover:bg-muted",
                        )}
                      >
                        <input
                          type="checkbox"
                          className="mt-1 size-4 shrink-0 accent-primary"
                          checked={checked}
                          disabled={disabled}
                          onChange={() => toggle(joining)}
                        />
                        <span className="min-w-0 flex-1">
                          <span className="block truncate font-medium">{joining.candidate.name}</span>
                          <span className="block truncate text-xs text-muted-foreground">
                            {joining.requirement.title} · {joining.client.name}
                          </span>
                          <span className="block text-xs text-muted-foreground">
                            {joining.feeModel === "PER_SELECTION" ? "Selected" : "Joined"}{" "}
                            {formatBusinessDate(joining.selectedOn ?? joining.joiningDate)}
                            {joining.client.billingDays ? `, billable from ${formatBusinessDate(joining.billableFrom)}` : ""}
                          </span>
                          {blocked && <span className="block text-xs text-danger">{joining.blockedReason}</span>}
                          {joining.openReplacementCase && <span className="block text-xs break-words text-warning">{openReplacementCaseText(joining.openReplacementCase)}</span>}
                          {joining.replacementBilling && <span className="block text-xs break-words text-warning">{replacementBilledText(joining.replacementBilling)}</span>}
                        </span>
                        {joining.feePaise !== null && <span className="tabular shrink-0 font-medium">{formatPaise(joining.feePaise)}</span>}
                      </label>
                    </li>
                  );
                })}
              </ul>
              <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={setPage} />
            </>
          )}
        </section>

        <div className="grid grid-cols-[minmax(0,1fr)] gap-4 sm:grid-cols-2">
          <Field id="invoiceDate" label="Invoice date">
            <Input id="invoiceDate" name="invoiceDate" type="date" defaultValue={todayInIndia()} max={todayInIndia()} />
          </Field>
          <Field id="dueDate" label="Due date">
            <Input id="dueDate" name="dueDate" type="date" />
          </Field>
          <p className="-mt-2 text-xs text-muted-foreground sm:col-span-2">
            Leave the due date empty for the job&apos;s approved payment terms, or {client?.creditDays ?? data?.defaultDueDays ?? "the default number of"} days after the invoice date{client?.creditDays != null ? ` (${client.name}'s credit days)` : ""}.
          </p>
          <div className="grid min-w-0 content-start gap-2">
            <Field id="placeOfSupplyCode" label="Place of supply">
              <Select value={supplyState} onValueChange={setSupplyState}>
                <SelectTrigger id="placeOfSupplyCode" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="client">State of the client GSTIN</SelectItem>
                  {GST_STATES.map((state) => (
                    <SelectItem key={state.code} value={state.code}>
                      {state.name} ({state.code})
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
            <p className="text-xs text-muted-foreground">A state other than ours means IGST; our own state means CGST and SGST. A saved draft always uses the client&apos;s state.</p>
          </div>
          <div className="sm:col-span-2">
            <Field id="notes" label="Notes on the invoice">
              <Textarea id="notes" name="notes" maxLength={1000} placeholder="Payment details, purchase order number" />
            </Field>
          </div>
        </div>

        <EligibilityPanel body={eligibilityBody} reason={overrideReason} onReason={setOverrideReason} />

        {needsConfirm && <ConfirmReplacementBilling lines={replacementLines} confirmed={confirmReplacement} onConfirmed={setConfirmReplacement} />}

        <div className="rounded-md bg-muted px-3 py-2 text-sm">
          <div className="flex items-baseline justify-between gap-2">
            <span className="text-muted-foreground">
              {pickedList.length} {pickedList.length === 1 ? "candidate" : "candidates"} chosen · subtotal
            </span>
            <span className="tabular font-semibold">{formatPaise(subtotal)}</span>
          </div>
          <p className="mt-1 text-xs text-muted-foreground">
            {data ? `${data.gstRatePercent}% GST` : "GST"} is added when you raise it: CGST + SGST in the same state as your agency, IGST otherwise.
          </p>
        </div>
        <FormErrorNote />
      </SheetBody>
      <SheetFooter>
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        {canDraft && (
          <Button type="button" variant="secondary" onClick={submitDraft} disabled={saveDraft.isPending || pickedList.length === 0}>
            <FilePen /> {saveDraft.isPending ? "Saving…" : "Save as draft"}
          </Button>
        )}
        <Button type="submit" disabled={raise.isPending || pickedList.length === 0 || settingsMissing || !eligibilityOk || (needsConfirm && !confirmReplacement)}>
          <FileText /> {raise.isPending ? "Raising…" : "Raise invoice"}
        </Button>
      </SheetFooter>
    </Form>
  );
}
