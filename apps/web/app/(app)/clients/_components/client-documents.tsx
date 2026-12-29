"use client";

import { CLIENT_DOCUMENT_KIND_LABEL, CLIENT_DOCUMENT_KINDS, CLIENT_DOCUMENT_LABEL_MAX, type ClientDocumentKind } from "@fa/shared";
import { Archive, Download, FileText, Upload } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { ArchiveDialog } from "@/components/patterns/archive-dialog";
import { ErrorNote } from "@/components/patterns/error-note";
import { Field } from "@/components/patterns/field";
import { Form, FormErrorNote } from "@/components/patterns/form";
import { LoadError } from "@/components/patterns/load-error";
import { Pager } from "@/components/patterns/pager";
import { StatusBadge } from "@/components/patterns/status-badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { errorMessage } from "@/lib/api/errors";
import { formatDateTime } from "@/lib/datetime";
import { DOCUMENT_ACCEPT, documentProblem } from "@/lib/document-file";
import { formatFileSize } from "@/lib/file-size";
import { useClampPage } from "@/lib/pagination";
import { saveBlob } from "@/lib/save-blob";
import { useCan } from "@/lib/permissions";
import { useArchiveClientDocument, useClientDocuments, useDownloadClientDocument, useUploadClientDocument, type ClientDocument } from "./client-document-queries";

const ALL = "all";

/**
 * A client's own papers (T-2346, D-22346) in the client sheet: PAN, incorporation, address proof, other. Every reader
 * lists and downloads (each download is logged by the API); `canWrite` adds the upload form and Archive, and
 * `canSeeArchived` (Owner, Manager) the "Show archived" switch. The API applies the client scope.
 */
export function ClientDocuments({ clientId, canWrite, canSeeArchived }: { clientId: string; canWrite: boolean; canSeeArchived: boolean }) {
  const canUpload = useCan("client_documents", "create") && canWrite;
  const canArchive = useCan("client_documents", "delete") && canWrite;
  const [page, setPage] = useState(1);
  const [kind, setKind] = useState<ClientDocumentKind | undefined>(undefined);
  const [archived, setArchived] = useState(false);
  const [adding, setAdding] = useState(false);
  const [archiving, setArchiving] = useState<ClientDocument | null>(null);
  const { data, isPending, error } = useClientDocuments(clientId, page, kind, archived);
  useClampPage(data, setPage);
  const download = useDownloadClientDocument(clientId);
  const archive = useArchiveClientDocument(clientId);

  const onDownload = (doc: ClientDocument) => {
    download.mutate(doc.id, { onSuccess: (blob) => saveBlob(blob, doc.fileName), onError: (e) => toast.error(errorMessage(e)) });
  };

  const onArchive = () => {
    if (!archiving) return;
    archive.mutate(archiving.id, {
      onSuccess: (saved) => {
        toast.success(`${saved.label} archived.`);
        setArchiving(null);
      },
      onError: (e) => toast.error(errorMessage(e)),
    });
  };

  return (
    <section aria-labelledby="client-documents-heading" className="grid grid-cols-[minmax(0,1fr)] gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 id="client-documents-heading" className="text-overline text-muted-foreground uppercase">
          Documents
        </h3>
        {canUpload && !adding && (
          <Button type="button" variant="outline" size="sm" onClick={() => setAdding(true)}>
            <Upload /> Upload document
          </Button>
        )}
      </div>
      {adding && (
        <UploadDocumentForm
          clientId={clientId}
          onDone={() => {
            setAdding(false);
            setPage(1);
          }}
        />
      )}
      <div className="flex flex-wrap items-center gap-3">
        <Select
          value={kind ?? ALL}
          onValueChange={(v) => {
            setKind(CLIENT_DOCUMENT_KINDS.find((k) => k === v));
            setPage(1);
          }}
        >
          <SelectTrigger size="sm" aria-label="Filter by document kind" className="w-48">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>All kinds</SelectItem>
            {CLIENT_DOCUMENT_KINDS.map((k) => (
              <SelectItem key={k} value={k}>
                {CLIENT_DOCUMENT_KIND_LABEL[k]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {canSeeArchived && (
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              className="size-4 accent-primary"
              checked={archived}
              onChange={(e) => {
                setArchived(e.target.checked);
                setPage(1);
              }}
            />
            Show archived
          </label>
        )}
      </div>
      {error ? (
        <LoadError error={error} compact />
      ) : isPending ? (
        <Skeleton className="h-12" />
      ) : data.total === 0 ? (
        <p className="text-sm text-muted-foreground">{kind ? "No documents of this kind." : canUpload ? "No documents yet. Upload the PAN, incorporation certificate or address proof." : "No documents yet."}</p>
      ) : (
        <>
          <ul className="grid gap-2">
            {data.items.map((doc) => (
              <li key={doc.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2 text-sm">
                <div className="flex min-w-0 items-center gap-2">
                  <FileText className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                  <div className="min-w-0">
                    <p className="flex flex-wrap items-center gap-2">
                      <span className="truncate font-medium">{doc.label}</span>
                      <StatusBadge tone="neutral">{CLIENT_DOCUMENT_KIND_LABEL[doc.kind]}</StatusBadge>
                      {doc.archivedAt && <StatusBadge tone="warning">Archived</StatusBadge>}
                    </p>
                    <p className="truncate text-xs text-muted-foreground">
                      {doc.fileName} · {formatFileSize(doc.sizeBytes)} · {formatDateTime(doc.createdAt)} · {doc.uploadedBy.name}
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-1">
                  <Button type="button" variant="ghost" size="sm" disabled={download.isPending} aria-label={`Download ${doc.label}`} onClick={() => onDownload(doc)}>
                    <Download /> Download
                  </Button>
                  {canArchive && !doc.archivedAt && (
                    <Button type="button" variant="ghost" size="icon-sm" aria-label={`Archive ${doc.label}`} onClick={() => setArchiving(doc)}>
                      <Archive />
                    </Button>
                  )}
                </div>
              </li>
            ))}
          </ul>
          {data.total > data.pageSize && <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={setPage} />}
        </>
      )}
      <ArchiveDialog
        open={archiving !== null}
        onOpenChange={(open) => !open && setArchiving(null)}
        title={archiving ? `Archive ${archiving.label}?` : "Archive this document?"}
        description="It leaves this client's documents. The file is kept and the Owner and Managers can still open it."
        confirmLabel="Archive document"
        pending={archive.isPending}
        onConfirm={onArchive}
      />
    </section>
  );
}

/** The inline upload form: kind, name and the file (PDF, JPG or PNG, 2 MB or smaller). */
function UploadDocumentForm({ clientId, onDone }: { clientId: string; onDone: () => void }) {
  const upload = useUploadClientDocument(clientId);
  const [kind, setKind] = useState<ClientDocumentKind>("PAN");
  const [problem, setProblem] = useState<string | null>(null);

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const formEl = event.currentTarget;
    const input = formEl.querySelector<HTMLInputElement>("input[type=file]");
    const file = input?.files?.[0];
    if (!file) {
      setProblem("Choose the document file to upload.");
      return;
    }
    const refused = documentProblem(file);
    setProblem(refused);
    if (refused) return;
    const label = String(new FormData(formEl).get("label") ?? "").trim();
    upload.mutate(
      { file, kind, label },
      {
        onSuccess: (saved) => {
          toast.success(`${saved.label} uploaded.`);
          onDone();
        },
      },
    );
  };

  return (
    <Form error={upload.error} onSubmit={onSubmit} aria-label="Upload document" className="grid grid-cols-[minmax(0,1fr)] gap-3 rounded-xl border bg-muted/40 p-3">
      <div className="grid grid-cols-[minmax(0,1fr)] gap-3 sm:grid-cols-2">
        <Field id="client-document-kind" name="kind" label="Kind" required>
          <Select value={kind} onValueChange={(v) => setKind(CLIENT_DOCUMENT_KINDS.find((k) => k === v) ?? "PAN")}>
            <SelectTrigger id="client-document-kind" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {CLIENT_DOCUMENT_KINDS.map((k) => (
                <SelectItem key={k} value={k}>
                  {CLIENT_DOCUMENT_KIND_LABEL[k]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
        <Field id="client-document-label" name="label" label="Name" required>
          <Input id="client-document-label" name="label" required maxLength={CLIENT_DOCUMENT_LABEL_MAX} placeholder="PAN card" autoComplete="off" />
        </Field>
      </div>
      <Field id="client-document-file" name="file" label="File" required hint="PDF, JPG or PNG, 2 MB or smaller.">
        <Input id="client-document-file" name="file" type="file" required accept={DOCUMENT_ACCEPT} />
      </Field>
      {problem && <ErrorNote>{problem}</ErrorNote>}
      <FormErrorNote />
      <div className="flex justify-end gap-2">
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" disabled={upload.isPending}>
          {upload.isPending ? "Uploading…" : "Upload"}
        </Button>
      </div>
    </Form>
  );
}
