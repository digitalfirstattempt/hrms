"use client";

import { canManageEmployeeDocuments } from "@fa/shared";
import { Archive, Download, FileText, Upload } from "lucide-react";
import { useRef, useState } from "react";
import { toast } from "sonner";
import { ArchiveDialog } from "@/components/patterns/archive-dialog";
import { ErrorNote } from "@/components/patterns/error-note";
import { LoadError } from "@/components/patterns/load-error";
import { Pager } from "@/components/patterns/pager";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { errorMessage } from "@/lib/api/errors";
import { formatDateTime } from "@/lib/datetime";
import { formatFileSize } from "@/lib/file-size";
import { saveBlob } from "@/lib/save-blob";
import { useCurrentUser } from "@/lib/session";
import { DOCUMENT_ACCEPT, documentProblem } from "./document-file";
import {
  useArchiveEmployeeDocument,
  useDownloadEmployeeDocument,
  useEmployeeDocuments,
  useUploadEmployeeDocument,
  type EmployeeDocument,
} from "./queries";

const PAGE_SIZE = 10;

/**
 * An employee's documents (F-050, F-052, T-408, D-056). The caller renders this only where the role may
 * read them (the Owner and Accounts anyone's, everyone their own); the Owner and Accounts also add and
 * archive. This only hides controls: the API refuses everything else with a 403.
 */
export function EmployeeDocuments({ employeeId, employeeName }: { employeeId: string; employeeName: string }) {
  const me = useCurrentUser();
  const mayChange = canManageEmployeeDocuments(me.role);
  const [page, setPage] = useState(1);
  const { data, error, isPending } = useEmployeeDocuments(employeeId, page, PAGE_SIZE);
  const download = useDownloadEmployeeDocument();
  const archive = useArchiveEmployeeDocument();
  const [archiving, setArchiving] = useState<EmployeeDocument | null>(null);

  const onDownload = (document: EmployeeDocument) => {
    download.mutate(
      { employeeId, documentId: document.id },
      { onSuccess: (blob) => saveBlob(blob, document.fileName), onError: (e) => toast.error(errorMessage(e)) },
    );
  };

  const onArchive = (document: EmployeeDocument) => {
    archive.mutate(
      { employeeId, documentId: document.id },
      {
        onSuccess: () => {
          toast.success(`${document.fileName} archived.`);
          setArchiving(null);
          // Archiving the last row of the last page leaves that page empty.
          if (data && data.items.length === 1 && page > 1) setPage(page - 1);
        },
        onError: (e) => toast.error(errorMessage(e)),
      },
    );
  };

  return (
    <section aria-labelledby="documents-heading" className="grid gap-3">
      <div>
        <h3 id="documents-heading" className="text-sm font-medium">
          Documents
        </h3>
        <p className="text-xs text-muted-foreground">
          {mayChange ? "ID proofs, offer letters and other papers. Only the Owner and Accounts add or archive them." : "Your documents. Only the Owner and Accounts can add them."}
        </p>
      </div>
      {error ? (
        <LoadError error={error} compact />
      ) : isPending ? (
        <div className="grid gap-2">
          <Skeleton className="h-14" />
          <Skeleton className="h-14" />
        </div>
      ) : data.items.length === 0 ? (
        <p className="text-sm text-muted-foreground">{mayChange ? "No documents yet. Add the first one below." : "No documents yet."}</p>
      ) : (
        <>
          <ul className="grid gap-2">
            {data.items.map((document) => (
              <li key={document.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2 text-sm">
                <div className="flex min-w-0 items-center gap-2">
                  <FileText className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                  <div className="min-w-0">
                    <p className="truncate font-medium">{document.fileName}</p>
                    <p className="text-xs text-muted-foreground">
                      {formatFileSize(document.sizeBytes)} · added by {document.uploadedBy.name} on {formatDateTime(document.uploadedAt)}
                    </p>
                  </div>
                </div>
                <div className="flex gap-2">
                  <Button type="button" variant="outline" size="sm" disabled={download.isPending} onClick={() => onDownload(document)}>
                    <Download /> Download
                  </Button>
                  {mayChange && (
                    <Button type="button" variant="outline" size="icon-sm" aria-label={`Archive ${document.fileName}`} onClick={() => setArchiving(document)}>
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
      {mayChange && <UploadForm employeeId={employeeId} onUploaded={() => setPage(1)} />}
      <ArchiveDialog
        open={archiving !== null}
        onOpenChange={(open) => !open && setArchiving(null)}
        title={`Archive ${archiving?.fileName ?? "document"}?`}
        description={`It leaves ${employeeName}'s documents list and can no longer be downloaded. The file is kept on the server.`}
        confirmLabel="Archive document"
        pending={archive.isPending}
        onConfirm={() => archiving && onArchive(archiving)}
      />
    </section>
  );
}

function UploadForm({ employeeId, onUploaded }: { employeeId: string; onUploaded: () => void }) {
  const upload = useUploadEmployeeDocument();
  const input = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const problem = file ? documentProblem(file) : null;

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!file || problem) return;
    upload.mutate(
      { employeeId, file },
      {
        onSuccess: (saved) => {
          toast.success(`${saved.fileName} added.`);
          setFile(null);
          if (input.current) input.current.value = "";
          onUploaded();
        },
      },
    );
  };

  return (
    <form onSubmit={onSubmit} className="grid gap-2 rounded-lg bg-muted/50 p-3">
      <Label htmlFor="document-file">Add a document</Label>
      <Input
        ref={input}
        id="document-file"
        type="file"
        accept={DOCUMENT_ACCEPT}
        aria-invalid={problem !== null}
        aria-describedby="document-file-hint"
        onChange={(event) => {
          upload.reset();
          setFile(event.target.files?.[0] ?? null);
        }}
      />
      <p id="document-file-hint" className="text-xs text-muted-foreground">
        PDF, JPG or PNG, up to 2 MB.
      </p>
      {problem && <ErrorNote variant="plain" size="xs">{problem}</ErrorNote>}
      {upload.error && <ErrorNote variant="plain" size="xs">{errorMessage(upload.error)}</ErrorNote>}
      <Button type="submit" size="sm" className="w-fit" disabled={!file || problem !== null || upload.isPending}>
        <Upload /> {upload.isPending ? "Uploading…" : "Upload"}
      </Button>
    </form>
  );
}
