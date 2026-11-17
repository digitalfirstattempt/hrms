"use client";

import {
  MAX_VENDOR_DOCUMENT_INTERVAL_DAYS,
  MAX_VENDOR_DOCUMENT_NOTE,
  VENDOR_DOCUMENT_EVENT_LABEL,
  VENDOR_DOCUMENT_KIND_LABEL,
  VENDOR_DOCUMENT_STATE_LABEL,
  type VendorDocumentState,
} from "@fa/shared";
import { CalendarClock, CircleCheck, FilePen } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { ChangeLog } from "@/components/patterns/change-log";
import { Field } from "@/components/patterns/field";
import { Form, FormErrorNote } from "@/components/patterns/form";
import { StatusBadge, type Tone } from "@/components/patterns/status-badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { formatBusinessDate, formatDateTime } from "@/lib/datetime";
import { wholeOrNull } from "@/lib/number-input";
import {
  useReportVendorDocumentChange,
  useSetVendorDocumentSchedule,
  useVendorDocumentEvents,
  useVendorDocuments,
  useVerifyVendorDocument,
  type Vendor,
  type VendorDocument,
} from "./queries";

const TONE: Record<VendorDocumentState, Tone> = { CURRENT: "success", DUE: "warning", EXPIRED: "danger" };

type Dialogue = { kind: "verify" | "change" | "schedule"; document: VendorDocument } | null;

/**
 * The vendor's bank, GST, PAN and agreement documents and when each is next re-verified (T-885, F-152, D-249 to D-251),
 * in the vendor's detail sheet. Everyone who reads the vendor sees the state; Owner and Managers (`canWrite`) mark a
 * document re-verified, report a changed detail (it is due today) and set its interval and expiry. The web works out
 * no day or state: it prints the API's.
 */
export function VendorDocuments({ vendor, canWrite }: { vendor: Vendor; canWrite: boolean }) {
  const documents = useVendorDocuments(vendor.id);
  const events = useVendorDocumentEvents(vendor.id);
  const [dialogue, setDialogue] = useState<Dialogue>(null);
  return (
    <section aria-labelledby="vendor-documents-heading" className="grid gap-3">
      <h3 id="vendor-documents-heading" className="text-sm font-semibold">
        Documents and re-verification
      </h3>
      {documents.error ? (
        <p className="text-sm text-destructive">Documents could not be loaded.</p>
      ) : !documents.data ? (
        <p className="text-sm text-muted-foreground">Loading…</p>
      ) : (
        <ul className="grid gap-2">
          {documents.data.map((document) => (
            <li key={document.id} className="grid gap-2 rounded-md border px-3 py-2 text-sm">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-medium">{VENDOR_DOCUMENT_KIND_LABEL[document.kind]}</span>
                <StatusBadge tone={TONE[document.state]}>{VENDOR_DOCUMENT_STATE_LABEL[document.state]}</StatusBadge>
              </div>
              <p className="text-xs text-muted-foreground">
                Review {document.state === "CURRENT" ? "on" : "was due"} {formatBusinessDate(document.dueOn)}
                {document.expiresOn && ` · Expires ${formatBusinessDate(document.expiresOn)}`} · Every {document.reviewIntervalDays} days
                {document.changeReportedOn && ` · Change reported ${formatBusinessDate(document.changeReportedOn)}`}
                {document.lastVerifiedAt && document.verifiedBy
                  ? ` · Verified by ${document.verifiedBy.name}, ${formatDateTime(document.lastVerifiedAt)}`
                  : " · Not verified yet"}
              </p>
              {canWrite && (
                <div className="flex flex-wrap gap-2">
                  <Button type="button" variant="outline" size="sm" onClick={() => setDialogue({ kind: "verify", document })}>
                    <CircleCheck /> Mark re-verified
                  </Button>
                  <Button type="button" variant="outline" size="sm" onClick={() => setDialogue({ kind: "change", document })}>
                    <FilePen /> Report change
                  </Button>
                  <Button type="button" variant="outline" size="sm" onClick={() => setDialogue({ kind: "schedule", document })}>
                    <CalendarClock /> Schedule
                  </Button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      {events.data && events.data.total > 0 && (
        <ChangeLog data={events.data} isPending={events.isPending} error={events.error}>
          {(e) => (
            <span className="font-medium">
              {VENDOR_DOCUMENT_KIND_LABEL[e.documentKind]}: {VENDOR_DOCUMENT_EVENT_LABEL[e.kind]}
            </span>
          )}
        </ChangeLog>
      )}
      <Dialog open={dialogue !== null} onOpenChange={(open) => !open && setDialogue(null)}>
        <DialogContent>
          {dialogue &&
            (dialogue.kind === "schedule" ? (
              <ScheduleForm key={dialogue.document.id} vendor={vendor} document={dialogue.document} onDone={() => setDialogue(null)} />
            ) : (
              <NoteForm key={dialogue.document.id + dialogue.kind} vendor={vendor} document={dialogue.document} change={dialogue.kind === "change"} onDone={() => setDialogue(null)} />
            ))}
        </DialogContent>
      </Dialog>
    </section>
  );
}

function NoteForm({ vendor, document, change, onDone }: { vendor: Vendor; document: VendorDocument; change: boolean; onDone: () => void }) {
  const verify = useVerifyVendorDocument(vendor.id);
  const report = useReportVendorDocumentChange(vendor.id);
  const action = change ? report : verify;
  const [note, setNote] = useState("");
  const label = VENDOR_DOCUMENT_KIND_LABEL[document.kind];
  return (
    <Form
      error={action.error}
      className="grid gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        action.mutate(
          { kind: document.kind, note: note.trim() || null },
          {
            onSuccess: () => {
              toast.success(change ? `${label} is due for review today.` : `${label} marked re-verified.`);
              onDone();
            },
          },
        );
      }}
    >
      <DialogHeader>
        <DialogTitle>{change ? `Report a change to ${label.toLowerCase()}?` : `Mark ${label.toLowerCase()} re-verified?`}</DialogTitle>
        <DialogDescription>
          {change
            ? `${vendor.name}'s ${label.toLowerCase()} becomes due for review today, and the Owner and its Manager are told.`
            : `${vendor.name}'s review clock for ${label.toLowerCase()} restarts today.`}
        </DialogDescription>
      </DialogHeader>
      <Field id="vendor-document-note" name="note" label="Note">
        <Textarea id="vendor-document-note" value={note} onChange={(event) => setNote(event.target.value)} maxLength={MAX_VENDOR_DOCUMENT_NOTE} placeholder="Optional, for example what was checked" />
      </Field>
      <FormErrorNote />
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" disabled={action.isPending}>
          {action.isPending ? "Saving…" : change ? "Report change" : "Mark re-verified"}
        </Button>
      </DialogFooter>
    </Form>
  );
}

function ScheduleForm({ vendor, document, onDone }: { vendor: Vendor; document: VendorDocument; onDone: () => void }) {
  const save = useSetVendorDocumentSchedule(vendor.id);
  const [days, setDays] = useState(String(document.reviewIntervalDays));
  const [expiresOn, setExpiresOn] = useState(document.expiresOn ?? "");
  const label = VENDOR_DOCUMENT_KIND_LABEL[document.kind];
  return (
    <Form
      error={save.error}
      className="grid gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        save.mutate(
          { kind: document.kind, reviewIntervalDays: wholeOrNull(days) ?? undefined, expiresOn: expiresOn || null },
          {
            onSuccess: () => {
              toast.success(`${label} schedule saved.`);
              onDone();
            },
          },
        );
      }}
    >
      <DialogHeader>
        <DialogTitle>{label} schedule</DialogTitle>
        <DialogDescription>How often {vendor.name}&apos;s {label.toLowerCase()} is re-verified, and the day it lapses, if it has one.</DialogDescription>
      </DialogHeader>
      <Field id="vendor-document-days" name="reviewIntervalDays" label="Review every (days)" required hint={`1 to ${MAX_VENDOR_DOCUMENT_INTERVAL_DAYS}`}>
        <Input id="vendor-document-days" type="number" min={1} max={MAX_VENDOR_DOCUMENT_INTERVAL_DAYS} step={1} required className="tabular" value={days} onChange={(event) => setDays(event.target.value)} />
      </Field>
      <Field id="vendor-document-expiry" name="expiresOn" label="Expiry date" hint="Leave empty for no expiry">
        <Input id="vendor-document-expiry" type="date" value={expiresOn} onChange={(event) => setExpiresOn(event.target.value)} />
      </Field>
      <FormErrorNote />
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" disabled={save.isPending}>
          {save.isPending ? "Saving…" : "Save schedule"}
        </Button>
      </DialogFooter>
    </Form>
  );
}
