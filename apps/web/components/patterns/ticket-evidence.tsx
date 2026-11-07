"use client";

import { VENDOR_TICKET_EVIDENCE_MAX } from "@fa/shared";
import { Download, FileText, Upload } from "lucide-react";
import { useRef, useState } from "react";
import { ErrorNote } from "@/components/patterns/error-note";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { errorMessage } from "@/lib/api/errors";
import { DOCUMENT_ACCEPT, documentProblem } from "@/lib/document-file";
import { formatDateTime } from "@/lib/datetime";
import { formatFileSize } from "@/lib/file-size";

type Evidence = { id: string; fileName: string; sizeBytes: number; uploadedAt: string; byVendor: boolean };

/** The part of a mutation this list drives, so the staff and the portal hooks both fit. */
type Upload = {
  mutate: (file: File, options: { onSuccess: () => void }) => void;
  isPending: boolean;
  error: Error | null;
  reset: () => void;
};

/**
 * The files on a vendor ticket (T-884, D-220) or a support request (T-1542, D-846): download each, and add one while
 * `canAdd` (a live one). `byVendor` means "added by the person who raised it"; `labels` names the two sides. The API
 * checks type, size and the file limit again; this only gives faster feedback.
 */
export function TicketEvidence({
  evidence,
  canAdd,
  onDownload,
  downloading,
  upload,
  max = VENDOR_TICKET_EVIDENCE_MAX,
  noun = "ticket",
  emptyText = "No evidence attached yet.",
  addLabel = "Add evidence",
  labels = { own: "vendor", other: "First Attempt" },
}: {
  evidence: Evidence[];
  canAdd: boolean;
  onDownload: (item: Evidence) => void;
  downloading: boolean;
  upload: Upload;
  max?: number;
  noun?: string;
  emptyText?: string;
  addLabel?: string;
  labels?: { own: string; other: string };
}) {
  const input = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const problem = file ? documentProblem(file) : null;
  const full = evidence.length >= max;

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!file || problem) return;
    upload.mutate(file, {
      onSuccess: () => {
        setFile(null);
        if (input.current) input.current.value = "";
      },
    });
  };

  return (
    <section aria-label="Evidence" className="grid gap-2">
      {evidence.length === 0 ? (
        <p className="text-sm text-muted-foreground">{emptyText}</p>
      ) : (
        <ul className="grid gap-2">
          {evidence.map((item) => (
            <li key={item.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2 text-sm">
              <div className="flex min-w-0 items-center gap-2">
                <FileText className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                <div className="min-w-0">
                  <p className="truncate font-medium">{item.fileName}</p>
                  <p className="text-xs text-muted-foreground">
                    {formatFileSize(item.sizeBytes)} · {item.byVendor ? labels.own : labels.other} · {formatDateTime(item.uploadedAt)}
                  </p>
                </div>
              </div>
              <Button type="button" variant="outline" size="sm" disabled={downloading} onClick={() => onDownload(item)} aria-label={`Download ${item.fileName}`}>
                <Download /> Download
              </Button>
            </li>
          ))}
        </ul>
      )}
      {canAdd &&
        (full ? (
          <p className="text-xs text-muted-foreground">A {noun} holds at most {max} files.</p>
        ) : (
          <form onSubmit={onSubmit} className="grid gap-2 rounded-lg bg-muted/50 p-3">
            <Label htmlFor="ticket-evidence-file">{addLabel}</Label>
            <Input
              ref={input}
              id="ticket-evidence-file"
              type="file"
              accept={DOCUMENT_ACCEPT}
              aria-invalid={problem !== null}
              onChange={(event) => {
                upload.reset();
                setFile(event.target.files?.[0] ?? null);
              }}
            />
            <p className="text-xs text-muted-foreground">A statement, screenshot or letter. PDF, JPG or PNG, up to 2 MB.</p>
            {problem && (
              <ErrorNote variant="plain" size="xs">
                {problem}
              </ErrorNote>
            )}
            {upload.error && (
              <ErrorNote variant="plain" size="xs">
                {errorMessage(upload.error)}
              </ErrorNote>
            )}
            <Button type="submit" size="sm" className="w-fit" disabled={!file || problem !== null || upload.isPending}>
              <Upload /> {upload.isPending ? "Uploading…" : "Upload"}
            </Button>
          </form>
        ))}
    </section>
  );
}
