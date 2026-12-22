"use client";

import { useState } from "react";
import {
  isSupportRequestLive,
  SUPPORT_REQUEST_CATEGORY_LABEL,
  SUPPORT_REQUEST_EVIDENCE_MAX,
  SUPPORT_REQUEST_NOTE_MAX,
  SUPPORT_REQUEST_OUTCOMES,
  SUPPORT_REQUEST_STATUS_LABEL,
  type SupportRequestOutcome,
} from "@fa/shared";
import { toast } from "sonner";
import { TicketEvidence } from "@/components/patterns/ticket-evidence";
import { Field } from "@/components/patterns/field";
import { Form, FormErrorNote } from "@/components/patterns/form";
import { SupportRequestStatusBadge } from "@/components/patterns/support-request-status-badge";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Sheet, SheetBody, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Textarea } from "@/components/ui/textarea";
import { errorMessage } from "@/lib/api/errors";
import { supportRequestCode } from "@/lib/codes";
import { saveBlob } from "@/lib/save-blob";
import { formatDateTimeWithYear } from "@/lib/datetime";
import { mutateThen } from "@/lib/mutate-then";
import {
  useAssignSupportRequest,
  useDownloadSupportEvidence,
  useUploadSupportEvidence,
  useResolveSupportRequest,
  useStartSupportRequest,
  useSupportOperators,
  useWithdrawSupportRequest,
  type SupportRequest,
} from "./queries";

const NOBODY = "nobody";

/** One support request (T-828, D-700): what was asked, its history and the steps the API allows (`canAct`). */
export function RequestSheet({ request, platform, onOpenChange }: { request: SupportRequest | null; platform: boolean; onOpenChange: (open: boolean) => void }) {
  return (
    <Sheet open={request !== null} onOpenChange={onOpenChange}>
      <SheetContent size="lg">{request && <Request key={request.id} request={request} platform={platform} />}</SheetContent>
    </Sheet>
  );
}

function Request({ request, platform }: { request: SupportRequest; platform: boolean }) {
  const download = useDownloadSupportEvidence(platform);
  const uploadFile = useUploadSupportEvidence(platform);
  return (
    <>
      <SheetHeader>
        <p className="font-mono text-xs text-muted-foreground">{supportRequestCode(request.code)}</p>
        <SheetTitle>{request.subject}</SheetTitle>
        <SheetDescription>
          {SUPPORT_REQUEST_CATEGORY_LABEL[request.category]} · {platform ? `${request.agency.name}, ` : ""}raised by {request.raisedBy.name} on {formatDateTimeWithYear(request.createdAt)}
        </SheetDescription>
      </SheetHeader>
      <SheetBody>
        <div className="flex flex-wrap items-center gap-2">
          <SupportRequestStatusBadge status={request.status} />
          {platform ? (
            <span className="text-sm">{request.assignedTo ? `With ${request.assignedTo.name}` : "Nobody has it yet"}</span>
          ) : (
            request.assigned && <span className="text-sm">The platform team has it.</span>
          )}
        </div>
        <section aria-label="What was asked" className="grid gap-1">
          <h3 className="text-overline tracking-wider text-muted-foreground uppercase">What was asked</h3>
          <p className="text-sm whitespace-pre-wrap">{request.description}</p>
        </section>
        {request.resolutionNote && (
          <section aria-label="How it ended" className="grid gap-1">
            <h3 className="text-overline tracking-wider text-muted-foreground uppercase">How it ended</h3>
            <p className="text-sm whitespace-pre-wrap">{request.resolutionNote}</p>
          </section>
        )}
        <section aria-labelledby="support-files" className="grid gap-2">
          <h3 id="support-files" className="text-overline tracking-wider text-muted-foreground uppercase">
            Attachments
          </h3>
          <TicketEvidence
            evidence={request.evidence.map((item) => ({ ...item, byVendor: item.byAgency === !platform }))}
            canAdd={isSupportRequestLive(request.status)}
            max={SUPPORT_REQUEST_EVIDENCE_MAX}
            noun="request"
            emptyText="Nothing attached yet."
            addLabel="Attach a file"
            labels={{ own: "you", other: platform ? "agency" : "platform team" }}
            downloading={download.isPending}
            onDownload={(item) =>
              download.mutate({ id: request.id, evidenceId: item.id }, { onSuccess: (blob) => saveBlob(blob, item.fileName), onError: (e) => toast.error(errorMessage(e)) })
            }
            upload={{
              mutate: (file, options) =>
                uploadFile.mutate(
                  { id: request.id, file },
                  {
                    onSuccess: () => {
                      toast.success("File added.");
                      options.onSuccess();
                    },
                  },
                ),
              isPending: uploadFile.isPending,
              error: uploadFile.error,
              reset: uploadFile.reset,
            }}
          />
        </section>
        <section aria-labelledby="support-history" className="grid gap-2">
          <h3 id="support-history" className="text-overline tracking-wider text-muted-foreground uppercase">
            History
          </h3>
          <ol className="grid gap-2" aria-label="Request history">
            {request.steps.map((step) => (
              <li key={step.id} className="rounded-md border px-3 py-2 text-sm">
                <p className="flex flex-wrap items-baseline justify-between gap-x-2">
                  <span className="font-medium">
                    {step.fromStatus === null ? "Raised" : step.assignmentChanged && step.fromStatus === step.toStatus ? "Assignment changed" : SUPPORT_REQUEST_STATUS_LABEL[step.toStatus]}
                  </span>
                  <span className="text-xs text-muted-foreground">
                    {step.byAgency ? (step.by?.name ?? "Agency") : (step.by?.name ?? "Platform team")} · {formatDateTimeWithYear(step.at)}
                  </span>
                </p>
                {platform && step.assignmentChanged && <p className="mt-1 text-muted-foreground">{step.assignedTo ? `Given to ${step.assignedTo.name}` : "Taken back"}</p>}
                {step.note && <p className="mt-1 whitespace-pre-wrap text-muted-foreground">{step.note}</p>}
              </li>
            ))}
          </ol>
        </section>
        {request.canAct && (platform ? <PlatformActions request={request} /> : <WithdrawAction request={request} />)}
      </SheetBody>
    </>
  );
}

function WithdrawAction({ request }: { request: SupportRequest }) {
  const [open, setOpen] = useState(false);
  const withdraw = useWithdrawSupportRequest();
  if (!open) {
    return (
      <div className="flex gap-2">
        <Button type="button" variant="outline" onClick={() => setOpen(true)}>
          Withdraw request
        </Button>
      </div>
    );
  }
  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const note = String(new FormData(event.currentTarget).get("note") ?? "").trim();
    void mutateThen(withdraw, { id: request.id, note }, { onSuccess: () => toast.success("Request withdrawn.") });
  };
  return (
    <Form error={withdraw.error} onSubmit={onSubmit} aria-label="Withdraw request" className="grid grid-cols-[minmax(0,1fr)] gap-3 rounded-xl border bg-muted/40 p-3">
      <Field id="withdraw-note" name="note" label="Note" hint="Optional. The platform team reads it.">
        <Textarea id="withdraw-note" name="note" rows={3} maxLength={SUPPORT_REQUEST_NOTE_MAX} />
      </Field>
      <FormErrorNote />
      <div className="flex justify-end gap-2">
        <Button type="button" variant="outline" size="sm" onClick={() => setOpen(false)}>
          Cancel
        </Button>
        <Button type="submit" size="sm" disabled={withdraw.isPending}>
          {withdraw.isPending ? "Saving…" : "Withdraw request"}
        </Button>
      </div>
    </Form>
  );
}

function PlatformActions({ request }: { request: SupportRequest }) {
  const [mode, setMode] = useState<"assign" | "resolve" | null>(null);
  const start = useStartSupportRequest();
  return (
    <section aria-label="Actions" className="grid gap-3">
      {mode === "assign" ? (
        <AssignForm request={request} onDone={() => setMode(null)} />
      ) : mode === "resolve" ? (
        <ResolveForm request={request} onDone={() => setMode(null)} />
      ) : (
        <div className="flex flex-wrap gap-2">
          {request.status === "OPEN" && (
            <Button type="button" variant="outline" disabled={start.isPending} onClick={() => start.mutate({ id: request.id, note: "" }, { onSuccess: () => toast.success("Request taken.") })}>
              Take it
            </Button>
          )}
          <Button type="button" variant="outline" onClick={() => setMode("assign")}>
            Assign
          </Button>
          <Button type="button" onClick={() => setMode("resolve")}>
            Resolve or close
          </Button>
        </div>
      )}
      {start.error && <p role="alert" className="text-sm text-destructive">{start.error.message}</p>}
    </section>
  );
}

function AssignForm({ request, onDone }: { request: SupportRequest; onDone: () => void }) {
  const assign = useAssignSupportRequest();
  const operators = useSupportOperators(true);
  const [person, setPerson] = useState(request.assignedTo?.id ?? NOBODY);
  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const note = String(new FormData(event.currentTarget).get("note") ?? "").trim();
    assign.mutate(
      { id: request.id, assigneeId: person === NOBODY ? null : person, note },
      {
        onSuccess: () => {
          toast.success("Assignment saved.");
          onDone();
        },
      },
    );
  };
  return (
    <Form error={assign.error} onSubmit={onSubmit} aria-label="Assign request" className="grid grid-cols-[minmax(0,1fr)] gap-3 rounded-xl border bg-muted/40 p-3">
      <Field id="assignee" label="Give it to" required>
        <Select value={person} onValueChange={setPerson}>
          <SelectTrigger id="assignee" className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={NOBODY}>Nobody</SelectItem>
            {operators.data?.map((o) => (
              <SelectItem key={o.id} value={o.id}>
                {o.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>
      <Field id="assign-note" name="note" label="Note" hint="Optional. The agency does not see who has it.">
        <Textarea id="assign-note" name="note" rows={2} maxLength={SUPPORT_REQUEST_NOTE_MAX} />
      </Field>
      <FormErrorNote />
      <div className="flex justify-end gap-2">
        <Button type="button" variant="outline" size="sm" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" size="sm" disabled={assign.isPending}>
          {assign.isPending ? "Saving…" : "Save assignment"}
        </Button>
      </div>
    </Form>
  );
}

function ResolveForm({ request, onDone }: { request: SupportRequest; onDone: () => void }) {
  const resolve = useResolveSupportRequest();
  const [outcome, setOutcome] = useState<SupportRequestOutcome>("RESOLVED");
  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const note = String(new FormData(event.currentTarget).get("note") ?? "").trim();
    void mutateThen(
      resolve,
      { id: request.id, outcome, note },
      {
        onSuccess: () => {
          toast.success(outcome === "RESOLVED" ? "Request resolved." : "Request closed.");
          onDone();
        },
      },
    );
  };
  return (
    <Form error={resolve.error} onSubmit={onSubmit} aria-label="Resolve request" className="grid grid-cols-[minmax(0,1fr)] gap-3 rounded-xl border bg-muted/40 p-3">
      <Field id="outcome" label="Outcome" required>
        <Select value={outcome} onValueChange={(v) => setOutcome(v as SupportRequestOutcome)}>
          <SelectTrigger id="outcome" className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {SUPPORT_REQUEST_OUTCOMES.map((o) => (
              <SelectItem key={o} value={o}>
                {SUPPORT_REQUEST_STATUS_LABEL[o]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>
      <Field id="resolve-note" name="note" label="Note to the agency" required hint="The agency reads this. It is final.">
        <Textarea id="resolve-note" name="note" required autoFocus rows={4} maxLength={SUPPORT_REQUEST_NOTE_MAX} />
      </Field>
      <FormErrorNote />
      <div className="flex justify-end gap-2">
        <Button type="button" variant="outline" size="sm" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" size="sm" disabled={resolve.isPending}>
          {resolve.isPending ? "Saving…" : "Record outcome"}
        </Button>
      </div>
    </Form>
  );
}
