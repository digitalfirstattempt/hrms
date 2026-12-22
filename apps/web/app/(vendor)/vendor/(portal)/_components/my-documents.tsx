"use client";

import { Upload } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { ErrorNote } from "@/components/patterns/error-note";
import { LoadError } from "@/components/patterns/load-error";
import { Pager } from "@/components/patterns/pager";
import { VendorDocumentList } from "@/components/patterns/vendor-document-list";
import { VendorFileUploadForm } from "@/components/patterns/vendor-file-upload-form";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { errorMessage } from "@/lib/api/errors";
import { useClampPage } from "@/lib/pagination";
import { saveBlob } from "@/lib/save-blob";
import { useCurrentVendor } from "@/lib/vendor-session";
import { useDownloadPortalDocument, usePortalAllDocuments, useUploadPortalFile, type PortalDocumentRow } from "./queries";

/**
 * "My documents" (T-2461, D-22461): every file the vendor has with the agency (its own uploads, files staff added,
 * and the files it sent for document requests), with an expiry badge and Download, and "Upload document" to send a
 * paper unasked. The vendor cannot archive; staff names are never sent here.
 */
export function MyDocuments() {
  const { agencyName } = useCurrentVendor();
  const [page, setPage] = useState(1);
  const [adding, setAdding] = useState(false);
  const { data, error, isPending, refetch } = usePortalAllDocuments(page);
  useClampPage(data?.files, setPage);
  const upload = useUploadPortalFile();
  const download = useDownloadPortalDocument();

  const onDownload = (row: PortalDocumentRow) => {
    download.mutate(row, { onSuccess: (blob) => saveBlob(blob, row.fileName), onError: (e) => toast.error(errorMessage(e)) });
  };

  // Request files ride along with page 1 only, so paging the uploaded files never repeats them.
  const rows = data ? [...data.files.items, ...(data.files.page === 1 ? data.others : [])] : [];

  return (
    <Card>
      <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-2">
        <div className="grid gap-1">
          <CardTitle className="text-base">My documents</CardTitle>
          <CardDescription>Your papers on file with {agencyName}. Upload a new or renewed document at any time.</CardDescription>
        </div>
        {!adding && (
          <Button type="button" variant="outline" size="sm" onClick={() => setAdding(true)}>
            <Upload /> Upload document
          </Button>
        )}
      </CardHeader>
      <CardContent className="grid gap-3">
        {adding && (
          <VendorFileUploadForm
            idPrefix="my-document"
            pending={upload.isPending}
            error={upload.error}
            onCancel={() => {
              upload.reset();
              setAdding(false);
            }}
            onSubmit={(body) =>
              upload.mutate(body, {
                onSuccess: (saved) => {
                  toast.success(`${saved.title} uploaded.`);
                  setAdding(false);
                  setPage(1);
                },
              })
            }
          />
        )}
        {error ? (
          <LoadError error={error} compact onRetry={() => void refetch()} />
        ) : isPending ? (
          <Skeleton className="h-20" />
        ) : rows.length === 0 ? (
          <p className="text-sm text-muted-foreground">No documents yet. Upload your PAN card, GST certificate or bank proof.</p>
        ) : (
          <>
            <VendorDocumentList rows={rows} downloading={download.isPending} onDownload={onDownload} />
            {data.othersTruncated && (
              <ErrorNote tone="warning" variant="plain" size="xs">
                Only your latest request files are listed here. Your profile lists every request.
              </ErrorNote>
            )}
            {data.files.total > data.files.pageSize && <Pager page={data.files.page} pageSize={data.files.pageSize} total={data.files.total} onPage={setPage} />}
          </>
        )}
      </CardContent>
    </Card>
  );
}
