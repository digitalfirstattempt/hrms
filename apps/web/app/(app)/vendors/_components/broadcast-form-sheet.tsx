"use client";

import { useState } from "react";
import { DEFAULT_PAGE_SIZE, MAX_BROADCAST_MESSAGE, MAX_BROADCAST_VENDORS, VENDOR_BROADCAST_KINDS, VENDOR_BROADCAST_KIND_LABEL, type VendorBroadcastKind } from "@fa/shared";
import { toast } from "sonner";
import { ErrorNote } from "@/components/patterns/error-note";
import { Field } from "@/components/patterns/field";
import { Form, FormErrorNote } from "@/components/patterns/form";
import { OptionPicker, useSettledSearch, type PickerOption } from "@/components/patterns/option-picker";
import { Pager } from "@/components/patterns/pager";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Sheet, SheetBody, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { requirementCode, vendorCode } from "@/lib/codes";
import { useBroadcastJobs, useSendBroadcast, useVendors, type VendorBroadcast } from "./queries";

/** New broadcast (T-890, D-300): a kind, the job it is about, the vendors and an optional message. The sender is the session user. */
export type BroadcastPrefill = { kind: VendorBroadcastKind; job: PickerOption };

/** `prefill` opens the sheet with the kind and job already chosen (T-991, D-904); the sender still picks the vendors. */
export function BroadcastFormSheet({ open, onOpenChange, onSent, prefill }: { open: boolean; onOpenChange: (open: boolean) => void; onSent: (broadcast: VendorBroadcast) => void; prefill?: BroadcastPrefill }) {
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent size="lg">
        <SheetHeader>
          <SheetTitle>New broadcast</SheetTitle>
          <SheetDescription>Vendors see it in their portal and you see who has opened it. Only vendors the job is shared with can be chosen.</SheetDescription>
        </SheetHeader>
        {open && <BroadcastForm prefill={prefill} onSent={onSent} onCancel={() => onOpenChange(false)} />}
      </SheetContent>
    </Sheet>
  );
}

function BroadcastForm({ prefill, onSent, onCancel }: { prefill?: BroadcastPrefill; onSent: (broadcast: VendorBroadcast) => void; onCancel: () => void }) {
  const send = useSendBroadcast();
  const [kind, setKind] = useState<VendorBroadcastKind>(prefill?.kind ?? "NEW_JOB");
  const [job, setJob] = useState<PickerOption | null>(prefill?.job ?? null);
  // Chosen vendors by id, kept across searches and pages.
  const [chosen, setChosen] = useState<Map<string, string>>(new Map());
  const [missing, setMissing] = useState<{ job?: string; vendors?: string }>({});
  const closing = kind === "JOB_CLOSED";

  const toggle = (id: string, name: string) =>
    setChosen((prev) => {
      const next = new Map(prev);
      if (next.has(id)) next.delete(id);
      else next.set(id, name);
      return next;
    });

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const problems = {
      job: job ? undefined : "Choose the job.",
      vendors: chosen.size > 0 ? undefined : "Choose at least one vendor.",
    };
    setMissing(problems);
    if (!job || chosen.size === 0) return;
    const message = String(new FormData(event.currentTarget).get("message") ?? "").trim();
    send.mutate(
      { requirementId: job.id, kind, vendorIds: [...chosen.keys()], message: message || null },
      {
        onSuccess: (broadcast) => {
          toast.success(`Broadcast sent to ${broadcast.recipientCount} ${broadcast.recipientCount === 1 ? "vendor" : "vendors"}.`);
          onSent(broadcast);
        },
      },
    );
  };

  return (
    <Form error={send.error} onSubmit={onSubmit} aria-label="New broadcast" className="flex min-h-0 flex-1 flex-col">
      <SheetBody className="gap-4">
        <Field id="broadcast-kind" name="kind" label="What happened" required>
          <Select
            value={kind}
            onValueChange={(v) => {
              const next = v as VendorBroadcastKind;
              // A closure is about a closed job, the others about an open one: a chosen job no longer fits.
              if ((next === "JOB_CLOSED") !== closing) setJob(null);
              setKind(next);
            }}
          >
            <SelectTrigger id="broadcast-kind" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {VENDOR_BROADCAST_KINDS.map((k) => (
                <SelectItem key={k} value={k}>
                  {VENDOR_BROADCAST_KIND_LABEL[k]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
        <JobPicker key={closing ? "closed" : "open"} status={closing ? "CLOSED" : "OPEN"} selected={job} onSelect={(o) => { setJob(o); setMissing((m) => ({ ...m, job: undefined })); }} error={missing.job} />
        <VendorChoice chosen={chosen} onToggle={toggle} error={missing.vendors} />
        <Field id="broadcast-message" name="message" label="Message" hint={`Optional. Up to ${MAX_BROADCAST_MESSAGE} characters.`}>
          <Textarea id="broadcast-message" name="message" rows={4} maxLength={MAX_BROADCAST_MESSAGE} placeholder="Two openings, start next week." />
        </Field>
        <FormErrorNote />
      </SheetBody>
      <SheetFooter>
        <Button type="button" variant="outline" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" disabled={send.isPending}>
          {send.isPending ? "Sending…" : `Send to ${chosen.size} ${chosen.size === 1 ? "vendor" : "vendors"}`}
        </Button>
      </SheetFooter>
    </Form>
  );
}

function JobPicker({ status, selected, onSelect, error }: { status: "OPEN" | "CLOSED"; selected: PickerOption | null; onSelect: (o: PickerOption) => void; error?: string }) {
  const search = useSettledSearch();
  const { data, error: loadError, isPending } = useBroadcastJobs(search.q, status);
  return (
    <OptionPicker
      id="broadcast-job"
      label={status === "CLOSED" ? "Closed job" : "Open job"}
      placeholder="Search title, client or location"
      selected={selected}
      onSelect={onSelect}
      error={error}
      typed={search.typed}
      onType={search.setTyped}
      loadError={loadError}
      isPending={isPending}
      options={data?.items.map((r) => ({ id: r.id, title: r.title, detail: `${requirementCode(r.code)} · ${r.client.name}` }))}
      emptyHint={status === "CLOSED" ? "No closed jobs of yours match." : "No open jobs of yours match."}
    />
  );
}

/** Active vendors to tick, searched and paged on the server (the search is a plain Input: a SearchBox is a form and cannot sit inside this one). */
function VendorChoice({ chosen, onToggle, error }: { chosen: Map<string, string>; onToggle: (id: string, name: string) => void; error?: string }) {
  const search = useSettledSearch();
  const [page, setPage] = useState(1);
  const { data, isPending, error: loadError } = useVendors({ q: search.q || undefined, status: "ACTIVE", page, pageSize: DEFAULT_PAGE_SIZE });
  const atLimit = chosen.size >= MAX_BROADCAST_VENDORS;
  return (
    <fieldset className="grid gap-2">
      <legend className="mb-1 text-sm font-medium">
        Vendors <span className="text-danger" aria-hidden="true">*</span> <span className="font-normal text-muted-foreground">({chosen.size} chosen)</span>
      </legend>
      <Input
        aria-label="Search vendors"
        placeholder="Search vendors"
        value={search.typed}
        onChange={(e) => {
          search.setTyped(e.target.value);
          setPage(1);
        }}
        onKeyDown={(e) => e.key === "Enter" && e.preventDefault()}
      />
      {loadError ? (
        <ErrorNote variant="plain" size="xs">
          Could not load vendors.
        </ErrorNote>
      ) : isPending ? (
        <Skeleton className="h-24" />
      ) : data.items.length === 0 ? (
        <p className="text-sm text-muted-foreground">No active vendors match.</p>
      ) : (
        <ul className="grid gap-1">
          {data.items.map((v) => {
            const on = chosen.has(v.id);
            return (
              <li key={v.id}>
                <label className="flex cursor-pointer items-center gap-3 rounded-md border px-3 py-2 text-sm has-[:checked]:bg-muted">
                  <input type="checkbox" className="size-4 accent-primary" checked={on} disabled={!on && atLimit} onChange={() => onToggle(v.id, v.name)} />
                  <span className="min-w-0">
                    <span className="block font-medium">{v.name}</span>
                    <span className="block font-mono text-xs text-muted-foreground">{vendorCode(v.code)}</span>
                  </span>
                </label>
              </li>
            );
          })}
        </ul>
      )}
      {data && <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={setPage} />}
      {atLimit && <p className="text-xs text-muted-foreground">You can pick up to {MAX_BROADCAST_VENDORS} vendors at once.</p>}
      {error && (
        <ErrorNote variant="plain" size="xs">
          {error}
        </ErrorNote>
      )}
    </fieldset>
  );
}
