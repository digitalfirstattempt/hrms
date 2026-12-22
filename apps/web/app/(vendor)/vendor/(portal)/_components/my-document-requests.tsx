"use client";

import { VENDOR_DOC_REQUEST_EVENT_LABEL, VENDOR_DOC_REQUEST_STATUS_LABEL, type VendorDocRequestStatus } from "@fa/shared";
import { Upload } from "lucide-react";
import { useRef, useState } from "react";
import { toast } from "sonner";
import { DocRequestFiles } from "@/components/patterns/doc-request-files";
import { ErrorNote } from "@/components/patterns/error-note";
import { LoadError } from "@/components/patterns/load-error";
import { StatusBadge, type Tone } from "@/components/patterns/status-badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { errorMessage } from "@/lib/api/errors";
import { formatDateTime } from "@/lib/datetime";
import { DOCUMENT_ACCEPT, documentProblem } from "@/lib/document-file";
import { saveBlob } from "@/lib/save-blob";
import { mutateThen } from "@/lib/mutate-then";
import { useCurrentVendor } from "@/lib/vendor-session";
import { useDownloadDocRequestFile, usePortalDocRequests, useUploadDocRequestFile, type PortalDocRequest } from "./queries";

const TONE: Record<VendorDocRequestStatus, Tone> = { REQUESTED: "info", SUBMITTED: "warning", CORRECTION_NEEDED: "danger", ACCEPTED: "success", CANCELLED: "neutral" };

const nextText = (status: VendorDocRequestStatus, agencyName: string): string => ({
  REQUESTED: `${agencyName} asked for this document. Send the file below.`,
  SUBMITTED: `Your file is with ${agencyName} for review.`,
  CORRECTION_NEEDED: `${agencyName} needs a corrected file. Read the comment and send it again below.`,
  ACCEPTED: "Accepted. Nothing more to do.",
  CANCELLED: `${agencyName} withdrew this request.`,
})[status];

/**
 * "Documents we asked for" (T-877, F-144, D-333 to D-335): the requests the agency made, its comments, and where the
 * vendor sends the file and any corrected one. Hidden when there are none. The API decides who may send; `canUpload`
 * only follows it. Staff names are never sent here.
 */
export function MyDocumentRequests() {
  const { data, error, isPending, refetch } = usePortalDocRequests();
  if (!error && !isPending && data.items.length === 0) return null;
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Documents we asked for</CardTitle>
        <CardDescription>Send each document here. If something needs fixing, you see what to correct and send a new file.</CardDescription>
      </CardHeader>
      <CardContent className="grid gap-3">
        {error ? (
          <LoadError error={error} compact onRetry={() => void refetch()} />
        ) : isPending ? (
          <Skeleton className="h-20" />
        ) : (
          <ul className="grid gap-3">
            {data.items.map((request) => (
              <RequestItem key={request.id} request={request} />
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}

function RequestItem({ request }: { request: PortalDocRequest }) {
  const { agencyName } = useCurrentVendor();
  const download = useDownloadDocRequestFile();
  return (
    <li className="grid gap-2 rounded-md border px-3 py-3 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-medium">{request.label}</span>
        <StatusBadge tone={TONE[request.status]}>{VENDOR_DOC_REQUEST_STATUS_LABEL[request.status]}</StatusBadge>
      </div>
      <p className="text-xs text-muted-foreground">{nextText(request.status, agencyName)}</p>
      <ol aria-label="History" className="grid gap-1.5">
        {request.history.map((event) => (
          <li key={event.id} className="grid gap-0.5 rounded-md bg-muted/50 px-3 py-1.5 text-xs">
            <span className="font-medium">
              {event.byVendor ? "You" : agencyName}: {VENDOR_DOC_REQUEST_EVENT_LABEL[event.kind]}
              {event.fileVersion ? ` (version ${event.fileVersion})` : ""}
            </span>
            {event.comment && <span className="whitespace-pre-line break-words">{event.comment}</span>}
            <span className="text-muted-foreground">{formatDateTime(event.at)}</span>
          </li>
        ))}
      </ol>
      <DocRequestFiles
        files={request.files}
        downloading={download.isPending}
        onDownload={(file) => download.mutate({ id: request.id, fileId: file.id }, { onSuccess: (blob) => saveBlob(blob, file.fileName), onError: (e) => toast.error(errorMessage(e)) })}
      />
      {request.canUpload && <UploadForm request={request} />}
    </li>
  );
}

function UploadForm({ request }: { request: PortalDocRequest }) {
  const upload = useUploadDocRequestFile();
  const input = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const problem = file ? documentProblem(file) : null;
  const inputId = `doc-request-file-${request.id}`;
  const correction = request.status === "CORRECTION_NEEDED";

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!file || problem) return;
    void mutateThen(
      upload,
      { id: request.id, file },
      {
        onSuccess: () => {
          toast.success(correction ? "Corrected file sent." : "File sent.");
          setFile(null);
          if (input.current) input.current.value = "";
        },
      },
    );
  };

  return (
    <form onSubmit={onSubmit} className="grid gap-2 rounded-lg bg-muted/50 p-3">
      <Label htmlFor={inputId}>{correction ? "Send a corrected file" : "Send the file"}</Label>
      <Input
        ref={input}
        id={inputId}
        type="file"
        accept={DOCUMENT_ACCEPT}
        aria-invalid={problem !== null}
        onChange={(event) => {
          upload.reset();
          setFile(event.target.files?.[0] ?? null);
        }}
      />
      <p className="text-xs text-muted-foreground">PDF, JPG or PNG, up to 2 MB.</p>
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
        <Upload /> {upload.isPending ? "Sending…" : correction ? "Send corrected file" : "Send file"}
      </Button>
    </form>
  );
}
