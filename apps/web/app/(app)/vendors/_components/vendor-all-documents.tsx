"use client";

import { Upload } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { ArchiveDialog } from "@/components/patterns/archive-dialog";
import { ErrorNote } from "@/components/patterns/error-note";
import { LoadError } from "@/components/patterns/load-error";
import { Pager } from "@/components/patterns/pager";
import { VendorDocumentList } from "@/components/patterns/vendor-document-list";
import { VendorFileUploadForm } from "@/components/patterns/vendor-file-upload-form";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { errorMessage } from "@/lib/api/errors";
import { useClampPage } from "@/lib/pagination";
import { saveBlob } from "@/lib/save-blob";
import { useCan } from "@/lib/permissions";
import { useArchiveVendorFile, useDownloadVendorDocument, useUploadVendorFile, useVendorAllDocuments, type Vendor, type VendorDocumentRow } from "./queries";

/**
 * Every file a vendor has (T-2461, D-22461) in the vendor sheet: uploaded files (a page), request files, the signed
 * agreement and agreement version PDFs, each with kind, title, expiry badge, who and when, and Download (each logged
 * by the API). `canWrite` (Owner, Manager on a live vendor) adds "Upload document" and Archive on uploaded files;
 * `canSeeArchived` the "Show archived" switch.
 */
export function VendorAllDocuments({ vendor, canWrite, canSeeArchived }: { vendor: Vendor; canWrite: boolean; canSeeArchived: boolean }) {
  const canUpload = useCan("vendor_documents", "create") && canWrite;
  const canArchive = useCan("vendor_documents", "delete") && canWrite;
  const [page, setPage] = useState(1);
  const [archived, setArchived] = useState(false);
  const [adding, setAdding] = useState(false);
  const [archiving, setArchiving] = useState<VendorDocumentRow | null>(null);
  const { data, isPending, error } = useVendorAllDocuments(vendor.id, page, archived);
  useClampPage(data?.files, setPage);
  const upload = useUploadVendorFile(vendor.id);
  const archive = useArchiveVendorFile(vendor.id);
  const download = useDownloadVendorDocument(vendor.id);

  const onDownload = (row: VendorDocumentRow) => {
    download.mutate(row, { onSuccess: (blob) => saveBlob(blob, row.fileName), onError: (e) => toast.error(errorMessage(e)) });
  };

  const onArchive = () => {
    if (!archiving) return;
    archive.mutate(archiving.id, {
      onSuccess: (saved) => {
        toast.success(`${saved.title} archived.`);
        setArchiving(null);
      },
      onError: (e) => toast.error(errorMessage(e)),
    });
  };

  // Other sources ride along with page 1 only, so paging the uploaded files never repeats them.
  const rows = data ? [...data.files.items, ...(data.files.page === 1 ? data.others : [])] : [];

  return (
    <section aria-labelledby="vendor-all-documents-heading" className="grid grid-cols-[minmax(0,1fr)] gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 id="vendor-all-documents-heading" className="text-overline text-muted-foreground uppercase">
          Documents
        </h3>
        {canUpload && !adding && (
          <Button type="button" variant="outline" size="sm" onClick={() => setAdding(true)}>
            <Upload /> Upload document
          </Button>
        )}
      </div>
      {adding && (
        <VendorFileUploadForm
          idPrefix="vendor-file"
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
      {error ? (
        <LoadError error={error} compact />
      ) : isPending ? (
        <Skeleton className="h-12" />
      ) : rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">{canUpload ? "No documents yet. Upload the vendor's papers or ask for them with a document request." : "No documents yet."}</p>
      ) : (
        <>
          <VendorDocumentList rows={rows} downloading={download.isPending} onDownload={onDownload} onArchive={canArchive ? setArchiving : undefined} />
          {data.othersTruncated && (
            <ErrorNote tone="warning" variant="plain" size="xs">
              Only the latest request files and agreement versions are listed here. Open Document requests or the agreement for the rest.
            </ErrorNote>
          )}
          {data.files.total > data.files.pageSize && <Pager page={data.files.page} pageSize={data.files.pageSize} total={data.files.total} onPage={setPage} />}
        </>
      )}
      <ArchiveDialog
        open={archiving !== null}
        onOpenChange={(open) => !open && setArchiving(null)}
        title={archiving ? `Archive ${archiving.title}?` : "Archive this document?"}
        description="It leaves this vendor's documents and the vendor portal. The file is kept and the Owner and Managers can still open it."
        confirmLabel="Archive document"
        pending={archive.isPending}
        onConfirm={onArchive}
      />
    </section>
  );
}
