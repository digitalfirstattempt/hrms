"use client";

import { VENDOR_DOC_REQUEST_KIND_LABEL, VENDOR_DOCUMENT_SOURCE_LABEL, VENDOR_FILE_EXPIRY_LABEL, vendorFileExpiry } from "@fa/shared";
import { Archive, Download, FileText } from "lucide-react";
import { StatusBadge } from "@/components/patterns/status-badge";
import { Button } from "@/components/ui/button";
import type { components } from "@/lib/api/schema";
import { formatBusinessDate, formatDateTime, todayInIndia } from "@/lib/datetime";
import { formatFileSize } from "@/lib/file-size";

export type VendorDocumentRow = components["schemas"]["VendorDocumentRow"];

/** A stable key for a row: ids of different sources never meet, but a request file and its request could. */
export function vendorDocumentKey(row: VendorDocumentRow): string {
  return `${row.source}:${row.agreementId ?? row.requestId ?? ""}:${row.id}`;
}

/**
 * The rows of a vendor's "All documents" list (T-2461, D-22461), for staff (the vendor sheet) and the vendor portal:
 * kind, title, an expiry badge (expired, or expiring within 30 days), who uploaded it and when, and Download. `onArchive`
 * adds Archive to live uploaded files (staff writers only; the vendor never archives).
 */
export function VendorDocumentList({
  rows,
  downloading,
  onDownload,
  onArchive,
}: {
  rows: VendorDocumentRow[];
  downloading: boolean;
  onDownload: (row: VendorDocumentRow) => void;
  onArchive?: (row: VendorDocumentRow) => void;
}) {
  const today = todayInIndia();
  return (
    <ul className="grid grid-cols-[minmax(0,1fr)] gap-2">
      {rows.map((row) => {
        const expiry = vendorFileExpiry(row.expiresOn, today);
        return (
          <li key={vendorDocumentKey(row)} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2 text-sm">
            <div className="flex min-w-0 flex-1 items-center gap-2">
              <FileText className="size-4 shrink-0 text-muted-foreground" aria-hidden />
              <div className="min-w-0">
                <p className="flex flex-wrap items-center gap-2">
                  <span className="min-w-0 break-words font-medium">{row.title}</span>
                  <StatusBadge tone="neutral">{VENDOR_DOC_REQUEST_KIND_LABEL[row.kind]}</StatusBadge>
                  {row.source !== "FILE" && <StatusBadge tone="info">{VENDOR_DOCUMENT_SOURCE_LABEL[row.source]}</StatusBadge>}
                  {expiry && <StatusBadge tone={expiry === "EXPIRED" ? "danger" : "warning"}>{VENDOR_FILE_EXPIRY_LABEL[expiry]}</StatusBadge>}
                  {row.archivedAt && <StatusBadge tone="warning">Archived</StatusBadge>}
                </p>
                <p className="break-words text-xs text-muted-foreground">
                  {row.fileName} · {formatFileSize(row.sizeBytes)} · {formatDateTime(row.uploadedAt)}
                  {row.uploadedBy && ` · ${row.uploadedBy}`}
                  {row.expiresOn && ` · Expires ${formatBusinessDate(row.expiresOn)}`}
                </p>
              </div>
            </div>
            <div className="flex items-center gap-1">
              <Button type="button" variant="ghost" size="sm" disabled={downloading} aria-label={`Download ${row.title}`} onClick={() => onDownload(row)}>
                <Download /> Download
              </Button>
              {onArchive && row.source === "FILE" && !row.archivedAt && (
                <Button type="button" variant="ghost" size="icon-sm" aria-label={`Archive ${row.title}`} onClick={() => onArchive(row)}>
                  <Archive />
                </Button>
              )}
            </div>
          </li>
        );
      })}
    </ul>
  );
}
