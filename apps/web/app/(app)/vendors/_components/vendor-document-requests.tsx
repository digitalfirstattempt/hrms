"use client";

import {
  VENDOR_DOC_REQUEST_COMMENT_MAX,
  VENDOR_DOC_REQUEST_EVENT_LABEL,
  VENDOR_DOC_REQUEST_KIND_LABEL,
  VENDOR_DOC_REQUEST_KINDS,
  VENDOR_DOC_REQUEST_LABEL_MAX,
  VENDOR_DOC_REQUEST_STATUS_LABEL,
  type VendorDocRequestKind,
  type VendorDocRequestStatus,
} from "@fa/shared";
import { Check, FilePlus, MessageSquare, Undo2, X } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { ChangeLog } from "@/components/patterns/change-log";
import { DocRequestFiles } from "@/components/patterns/doc-request-files";
import { FilePreviewDialog } from "@/components/patterns/file-preview-dialog";
import { Field, invalidProps } from "@/components/patterns/field";
import { Form, FormErrorNote } from "@/components/patterns/form";
import { LoadError } from "@/components/patterns/load-error";
import { Pager } from "@/components/patterns/pager";
import { StatusBadge, type Tone } from "@/components/patterns/status-badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { errorMessage } from "@/lib/api/errors";
import { saveBlob } from "@/lib/save-blob";
import { useCan } from "@/lib/permissions";
import { useDocRequestWrite, useDownloadDocRequestFile, useVendorDocRequestHistory, useVendorDocRequests, type DocRequestStep, type Vendor, type VendorDocRequest } from "./queries";

const TONE: Record<VendorDocRequestStatus, Tone> = { REQUESTED: "info", SUBMITTED: "warning", CORRECTION_NEEDED: "danger", ACCEPTED: "success", CANCELLED: "neutral" };

type Dialogue = { kind: "new" } | { kind: DocRequestStep; request: VendorDocRequest };

const COPY: Record<DocRequestStep, { title: string; description: string; submit: string; label: string; required: boolean }> = {
  comment: { title: "Add a comment", description: "The vendor reads it in its portal. The request keeps its status.", submit: "Add comment", label: "Comment", required: true },
  "request-correction": { title: "Ask for a correction", description: "The file goes back to the vendor with your comment. The vendor sends a corrected file; every version is kept.", submit: "Ask for correction", label: "What to correct", required: true },
  accept: { title: "Accept this document?", description: "The request closes. This cannot be undone.", submit: "Accept document", label: "Comment (optional)", required: false },
  cancel: { title: "Cancel this request?", description: "The request closes and the vendor can no longer send a file for it.", submit: "Cancel request", label: "Reason (optional)", required: false },
};

/**
 * The documents staff asked a vendor for and the vendor's files (T-877, F-144, D-333 to D-335), in its detail sheet.
 * Everyone who reads the vendor sees the requests and the history; Owner and Managers (`canWrite`) ask, comment, send a
 * file back for correction, accept and cancel. The API decides what is allowed; the buttons follow `canAct` and the
 * status it sends. An open request also stops the vendor being approved.
 */
export function VendorDocumentRequests({ vendor, canWrite }: { vendor: Vendor; canWrite: boolean }) {
  const canAsk = useCan("vendor_documents", "create") && canWrite;
  const canFollowUp = useCan("vendor_documents", "edit") && canWrite;
  const canAccept = useCan("vendor_documents", "approve") && canWrite;
  const requests = useVendorDocRequests(vendor.id);
  const [page, setPage] = useState(1);
  const history = useVendorDocRequestHistory(vendor.id, page);
  const download = useDownloadDocRequestFile(vendor.id);
  const [dialogue, setDialogue] = useState<Dialogue | null>(null);
  // The file open in the preview (T-2065, D-2142): fetched through the same scoped download route, shown in place.
  const [preview, setPreview] = useState<{ title: string; load: () => Promise<Blob> } | null>(null);
  const rejected = vendor.verificationStatus === "REJECTED";

  return (
    <section aria-labelledby="vendor-doc-requests-heading" className="grid gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 id="vendor-doc-requests-heading" className="text-sm font-semibold">
          Document requests
        </h3>
        {canAsk && !vendor.archivedAt && (
          <Button type="button" variant="outline" size="sm" disabled={rejected} onClick={() => setDialogue({ kind: "new" })}>
            <FilePlus /> Request a document
          </Button>
        )}
      </div>
      {rejected && canAsk && <p className="text-xs text-muted-foreground">The review is rejected. Reopen it before you ask for documents.</p>}
      {requests.error ? (
        <LoadError error={requests.error} compact onRetry={() => void requests.refetch()} />
      ) : requests.isPending ? (
        <Skeleton className="h-16" />
      ) : requests.data.items.length === 0 ? (
        <p className="text-sm text-muted-foreground">No documents requested yet.</p>
      ) : (
        <ul className="grid gap-2">
          {requests.data.items.map((request) => (
            <li key={request.id} className="grid gap-2 rounded-md border px-3 py-2 text-sm">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-medium">{request.label}</span>
                <StatusBadge tone={TONE[request.status]}>{VENDOR_DOC_REQUEST_STATUS_LABEL[request.status]}</StatusBadge>
              </div>
              {request.latestComment && <p className="whitespace-pre-line break-words text-xs">{request.latestComment}</p>}
              <DocRequestFiles
                files={request.files}
                downloading={download.isPending}
                onDownload={(file) => download.mutate({ id: request.id, fileId: file.id }, { onSuccess: (blob) => saveBlob(blob, file.fileName), onError: (e) => toast.error(errorMessage(e)) })}
                onPreview={(file) => setPreview({ title: `${request.label}: ${file.fileName}`, load: () => download.mutateAsync({ id: request.id, fileId: file.id }) })}
              />
              {(canFollowUp || canAccept) && request.canAct && (
                <div className="flex flex-wrap gap-2">
                  {canFollowUp && (
                    <Button type="button" variant="outline" size="sm" onClick={() => setDialogue({ kind: "comment", request })}>
                      <MessageSquare /> Comment
                    </Button>
                  )}
                  {canFollowUp && request.status === "SUBMITTED" && (
                    <Button type="button" variant="outline" size="sm" onClick={() => setDialogue({ kind: "request-correction", request })}>
                      <Undo2 /> Ask for correction
                    </Button>
                  )}
                  {canAccept && request.status === "SUBMITTED" && (
                    <Button type="button" size="sm" onClick={() => setDialogue({ kind: "accept", request })}>
                      <Check /> Accept
                    </Button>
                  )}
                  {canFollowUp && (
                    <Button type="button" variant="outline" size="sm" onClick={() => setDialogue({ kind: "cancel", request })}>
                      <X /> Cancel request
                    </Button>
                  )}
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      {history.data && history.data.total > 0 && (
        <div className="grid gap-2">
          <ChangeLog
            data={{ items: history.data.items.map((e) => ({ ...e, note: e.comment, changedBy: { name: e.by?.name ?? "Vendor" }, createdAt: e.at })) }}
            isPending={history.isPending}
            error={history.error}
          >
            {(e) => (
              <span className="font-medium">
                {VENDOR_DOC_REQUEST_EVENT_LABEL[e.kind]}: {e.requestLabel}
                {e.fileVersion ? ` (version ${e.fileVersion})` : ""}
              </span>
            )}
          </ChangeLog>
          {history.data.total > history.data.pageSize && <Pager page={history.data.page} pageSize={history.data.pageSize} total={history.data.total} onPage={setPage} />}
        </div>
      )}
      <FilePreviewDialog title={preview?.title ?? null} load={preview?.load ?? null} onClose={() => setPreview(null)} />
      <Dialog open={dialogue !== null} onOpenChange={(open) => !open && setDialogue(null)}>
        <DialogContent>
          {dialogue?.kind === "new" && <NewRequestForm key="new" vendor={vendor} onDone={() => setDialogue(null)} />}
          {dialogue && dialogue.kind !== "new" && <StepForm key={dialogue.request.id + dialogue.kind} vendor={vendor} request={dialogue.request} step={dialogue.kind} onDone={() => setDialogue(null)} />}
        </DialogContent>
      </Dialog>
    </section>
  );
}

function NewRequestForm({ vendor, onDone }: { vendor: Vendor; onDone: () => void }) {
  const { create } = useDocRequestWrite(vendor.id);
  const [kind, setKind] = useState<VendorDocRequestKind>("PAN_CARD");
  const [label, setLabel] = useState("");
  const [comment, setComment] = useState("");
  const [labelError, setLabelError] = useState<string | null>(null);

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (kind === "OTHER" && !label.trim()) {
      setLabelError("Name the document you need.");
      return;
    }
    setLabelError(null);
    create.mutate(
      { kind, label: kind === "OTHER" ? label.trim() : null, comment: comment.trim() || null },
      {
        onSuccess: () => {
          toast.success("Document requested.");
          onDone();
        },
      },
    );
  };

  return (
    <Form error={create.error} className="grid gap-4" onSubmit={onSubmit}>
      <DialogHeader>
        <DialogTitle>Request a document</DialogTitle>
        <DialogDescription>The vendor sees the request and your message in its portal and sends the file there.</DialogDescription>
      </DialogHeader>
      <Field id="doc-request-kind" name="kind" label="Document" required>
        <Select value={kind} onValueChange={(v) => setKind(VENDOR_DOC_REQUEST_KINDS.find((k) => k === v) ?? "PAN_CARD")}>
          <SelectTrigger id="doc-request-kind" className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {VENDOR_DOC_REQUEST_KINDS.map((k) => (
              <SelectItem key={k} value={k}>
                {VENDOR_DOC_REQUEST_KIND_LABEL[k]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>
      {kind === "OTHER" && (
        <Field id="doc-request-label" name="label" label="Document name" required error={labelError}>
          <Input id="doc-request-label" value={label} onChange={(event) => setLabel(event.target.value)} maxLength={VENDOR_DOC_REQUEST_LABEL_MAX} {...invalidProps("doc-request-label", labelError)} />
        </Field>
      )}
      <Field id="doc-request-comment" name="comment" label="Message to the vendor" hint="What to send, for example both sides of the card.">
        <Textarea id="doc-request-comment" value={comment} onChange={(event) => setComment(event.target.value)} maxLength={VENDOR_DOC_REQUEST_COMMENT_MAX} />
      </Field>
      <FormErrorNote />
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" disabled={create.isPending}>
          {create.isPending ? "Saving…" : "Request document"}
        </Button>
      </DialogFooter>
    </Form>
  );
}

function StepForm({ vendor, request, step, onDone }: { vendor: Vendor; request: VendorDocRequest; step: DocRequestStep; onDone: () => void }) {
  const { step: write } = useDocRequestWrite(vendor.id);
  const copy = COPY[step];
  const [text, setText] = useState("");
  const [textError, setTextError] = useState<string | null>(null);

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const comment = text.trim();
    if (copy.required && !comment) {
      setTextError("Write a comment the vendor can act on.");
      return;
    }
    setTextError(null);
    write.mutate(
      { id: request.id, step, comment: comment || null },
      {
        onSuccess: () => {
          toast.success(`${copy.submit}: done.`);
          onDone();
        },
      },
    );
  };

  return (
    <Form error={write.error} className="grid gap-4" onSubmit={onSubmit}>
      <DialogHeader>
        <DialogTitle>{copy.title}</DialogTitle>
        <DialogDescription>
          {request.label}. {copy.description}
        </DialogDescription>
      </DialogHeader>
      <Field id="doc-request-step-comment" name="comment" label={copy.label} required={copy.required} error={textError}>
        <Textarea id="doc-request-step-comment" value={text} onChange={(event) => setText(event.target.value)} maxLength={VENDOR_DOC_REQUEST_COMMENT_MAX} {...invalidProps("doc-request-step-comment", textError)} />
      </Field>
      <FormErrorNote />
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone}>
          Close
        </Button>
        <Button type="submit" variant={step === "cancel" ? "destructive" : "default"} disabled={write.isPending}>
          {write.isPending ? "Saving…" : copy.submit}
        </Button>
      </DialogFooter>
    </Form>
  );
}
