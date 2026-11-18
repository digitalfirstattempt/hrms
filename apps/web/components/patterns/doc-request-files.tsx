"use client";

import { Download, Eye, FileText } from "lucide-react";
import { Button } from "@/components/ui/button";
import { formatDateTime } from "@/lib/datetime";
import { formatFileSize } from "@/lib/file-size";

type RequestFile = { id: string; version: number; fileName: string; sizeBytes: number; uploadedAt: string };

/**
 * The versions of the file a vendor sent for a document request (T-877, D-333): every one is kept, the newest last.
 * Staff and the portal both show it; each passes its own download. Staff also pass `onPreview` to open the file in
 * place (T-2065, D-2142).
 */
export function DocRequestFiles({
  files,
  downloading,
  onDownload,
  onPreview,
}: {
  files: RequestFile[];
  downloading: boolean;
  onDownload: (file: RequestFile) => void;
  onPreview?: (file: RequestFile) => void;
}) {
  if (files.length === 0) return <p className="text-xs text-muted-foreground">No file sent yet.</p>;
  return (
    <ul className="grid gap-1.5">
      {files.map((file) => (
        <li key={file.id} className="flex flex-wrap items-center justify-between gap-2 rounded-md border px-3 py-1.5 text-xs">
          <div className="flex min-w-0 items-center gap-2">
            <FileText className="size-4 shrink-0 text-muted-foreground" aria-hidden />
            <div className="min-w-0">
              <p className="truncate font-medium">
                Version {file.version}: {file.fileName}
              </p>
              <p className="text-muted-foreground">
                {formatFileSize(file.sizeBytes)} · {formatDateTime(file.uploadedAt)}
              </p>
            </div>
          </div>
          <div className="flex gap-2">
            {onPreview && (
              <Button type="button" variant="outline" size="sm" onClick={() => onPreview(file)} aria-label={`Preview version ${file.version}, ${file.fileName}`}>
                <Eye /> Preview
              </Button>
            )}
            <Button type="button" variant="outline" size="sm" disabled={downloading} onClick={() => onDownload(file)} aria-label={`Download version ${file.version}, ${file.fileName}`}>
              <Download /> Download
            </Button>
          </div>
        </li>
      ))}
    </ul>
  );
}
