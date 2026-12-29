"use client";

import { Download, FileText, Upload } from "lucide-react";
import { useRef, useState } from "react";
import { toast } from "sonner";
import { ErrorNote } from "@/components/patterns/error-note";
import { LoadError } from "@/components/patterns/load-error";
import { Pager } from "@/components/patterns/pager";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { errorMessage } from "@/lib/api/errors";
import { formatDateTime } from "@/lib/datetime";
import { DOCUMENT_ACCEPT, documentProblem } from "@/lib/document-file";
import { formatFileSize } from "@/lib/file-size";
import { useClampPage } from "@/lib/pagination";
import { saveBlob } from "@/lib/save-blob";
import { useCan } from "@/lib/permissions";
import { useDownloadGstCertificate, useGstCertificates, useUploadGstCertificate } from "./gst-certificate-queries";

/**
 * A client's GST certificate (T-1701, D-2131), in the client sheet: the current file and older versions, each downloadable.
 * An upload (PDF, JPG or PNG, 2 MB or smaller) becomes the next version when `canWrite`. The API applies the client scope.
 */
export function ClientGstCertificate({ clientId, canWrite }: { clientId: string; canWrite: boolean }) {
  const canUpload = useCan("client_documents", "create") && canWrite;
  const [page, setPage] = useState(1);
  const [problem, setProblem] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const { data, isPending, error } = useGstCertificates(clientId, page);
  const upload = useUploadGstCertificate(clientId);
  const download = useDownloadGstCertificate(clientId);
  useClampPage(data, setPage);

  const onChoose = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    const refused = documentProblem(file);
    setProblem(refused);
    if (refused) return;
    upload.mutate(file, {
      onSuccess: (saved) => {
        toast.success(`GST certificate version ${saved.version} saved.`);
        setPage(1);
      },
      onError: (e) => setProblem(errorMessage(e)),
    });
  };

  const onDownload = (version: number, fileName: string) => {
    download.mutate(version, { onSuccess: (blob) => saveBlob(blob, fileName), onError: (e) => toast.error(errorMessage(e)) });
  };

  return (
    <section aria-labelledby="gst-certificate-heading" className="grid gap-2">
      <div className="flex items-center justify-between gap-2">
        <h3 id="gst-certificate-heading" className="text-overline text-muted-foreground uppercase">
          GST certificate
        </h3>
        {canUpload && (
          <>
            <input ref={input} type="file" accept={DOCUMENT_ACCEPT} className="sr-only" tabIndex={-1} aria-label="GST certificate file" onChange={onChoose} />
            <Button type="button" variant="outline" size="sm" disabled={upload.isPending} onClick={() => input.current?.click()}>
              <Upload /> {upload.isPending ? "Uploading…" : data && data.total > 0 ? "New version" : "Upload"}
            </Button>
          </>
        )}
      </div>
      {problem && <ErrorNote>{problem}</ErrorNote>}
      {error ? (
        <LoadError error={error} compact />
      ) : isPending ? (
        <Skeleton className="h-12" />
      ) : data.total === 0 ? (
        <p className="text-sm text-muted-foreground">No GST certificate yet.{canUpload ? " Upload a PDF, JPG or PNG, 2 MB or smaller." : ""}</p>
      ) : (
        <>
          <ul className="grid gap-2">
            {data.items.map((v) => (
              <li key={v.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2 text-sm">
                <div className="flex min-w-0 items-center gap-2">
                  <FileText className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                  <div className="min-w-0">
                    <p className="truncate font-medium">{v.fileName}</p>
                    <p className="text-xs text-muted-foreground">
                      Version {v.version}
                      {v.version === data.total ? " (current)" : ""} · {formatFileSize(v.sizeBytes)} · {formatDateTime(v.uploadedAt)} · {v.uploadedBy.name}
                    </p>
                  </div>
                </div>
                <Button type="button" variant="ghost" size="sm" disabled={download.isPending} aria-label={`Download GST certificate version ${v.version}`} onClick={() => onDownload(v.version, v.fileName)}>
                  <Download /> Download
                </Button>
              </li>
            ))}
          </ul>
          {data.total > data.pageSize && <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={setPage} />}
        </>
      )}
    </section>
  );
}
