"use client";

import { Download, FileText, Upload } from "lucide-react";
import { useRef, useState } from "react";
import { toast } from "sonner";
import { ErrorNote } from "@/components/patterns/error-note";
import { Button } from "@/components/ui/button";
import { errorMessage } from "@/lib/api/errors";
import { formatDateTime } from "@/lib/datetime";
import { formatFileSize } from "@/lib/file-size";
import { saveBlob } from "@/lib/save-blob";
import { AGREEMENT_ACCEPT, agreementProblem } from "./format";
import { useDownloadVendorAgreement, useUploadVendorAgreement, type Vendor } from "./queries";

/**
 * The vendor's signed agreement (T-704, D-050), in the vendor's detail sheet: the current PDF with
 * a download button for everyone who opens the sheet (Owner, Manager, Accounts), and upload or
 * replace for the Owner and Managers (`canWrite`). The file rules are the resume's, narrowed to
 * PDF; the API checks them again.
 */
export function VendorAgreement({ vendor, canWrite }: { vendor: Vendor; canWrite: boolean }) {
  const input = useRef<HTMLInputElement>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const upload = useUploadVendorAgreement(vendor.id);
  const download = useDownloadVendorAgreement(vendor.id);
  const { agreement } = vendor;

  const onChoose = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    const refused = agreementProblem(file);
    setProblem(refused);
    if (refused) return;
    upload.mutate(file, {
      onSuccess: () => toast.success(`Agreement for ${vendor.name} saved.`),
      onError: (e) => setProblem(errorMessage(e)),
    });
  };

  const onDownload = (fileName: string) => {
    download.mutate(undefined, {
      onSuccess: (blob) => saveBlob(blob, fileName),
      onError: (e) => toast.error(errorMessage(e)),
    });
  };

  return (
    <section aria-labelledby="vendor-agreement-heading" className="grid gap-3">
      <div className="flex items-center justify-between gap-2">
        <h3 id="vendor-agreement-heading" className="text-sm font-semibold">
          Agreement
        </h3>
        {canWrite && (
          <>
            <input ref={input} type="file" accept={AGREEMENT_ACCEPT} className="sr-only" tabIndex={-1} aria-label="Signed agreement file" onChange={onChoose} />
            <Button type="button" variant="outline" size="sm" disabled={upload.isPending} onClick={() => input.current?.click()}>
              <Upload /> {upload.isPending ? "Uploading…" : agreement ? "Replace agreement" : "Upload agreement"}
            </Button>
          </>
        )}
      </div>
      {agreement ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2 text-sm">
          <div className="flex min-w-0 items-center gap-2">
            <FileText className="size-4 shrink-0 text-muted-foreground" aria-hidden />
            <div className="min-w-0">
              <p className="truncate font-medium">{agreement.fileName}</p>
              <p className="text-xs text-muted-foreground">
                {formatFileSize(agreement.sizeBytes)} · uploaded {formatDateTime(agreement.uploadedAt)}
              </p>
            </div>
          </div>
          <Button type="button" variant="outline" size="sm" disabled={download.isPending} onClick={() => onDownload(agreement.fileName)}>
            <Download /> Download
          </Button>
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">No signed agreement yet.{canWrite ? " Upload the signed PDF (2 MB or smaller)." : ""}</p>
      )}
      {problem && <ErrorNote variant="plain" size="xs">{problem}</ErrorNote>}
    </section>
  );
}
