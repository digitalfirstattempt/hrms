"use client";

import { Download, Upload } from "lucide-react";
import { useRef } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { errorMessage } from "@/lib/api/errors";
import { formatDateTime } from "@/lib/datetime";
import { formatFileSize } from "@/lib/file-size";
import { RESUME_ACCEPT, RESUME_MAX_BYTES } from "@/lib/resume-file";
import { saveBlob } from "@/lib/save-blob";
import { useDownloadJdFile, useUploadJdFile, type Requirement } from "./queries";

/** The JD's file types, the same as a resume's (D-025): the API checks the bytes again. */
export const JD_FILE_ACCEPT = RESUME_ACCEPT;

/** A sentence when the chosen JD file can't be uploaded, else `null`. The API checks again. */
export function jdFileProblem(file: { name: string; size: number }): string | null {
  const name = file.name.toLowerCase();
  if (![".pdf", ".doc", ".docx"].some((ext) => name.endsWith(ext))) return "The JD file must be a PDF, DOC or DOCX file.";
  if (file.size === 0) return "The JD file is empty.";
  if (file.size > RESUME_MAX_BYTES) return "The JD file must be 2 MB or smaller.";
  return null;
}

/**
 * The JD file (T-2151, Excel FLOW-012): every reader downloads it; `canWrite` roles (Owner, Manager) add or replace it on
 * a requirement that is not archived. The API checks the type, the 2 MB limit and the plan's storage.
 */
export function RequirementJdFile({ requirement, canWrite }: { requirement: Requirement; canWrite: boolean }) {
  const upload = useUploadJdFile();
  const download = useDownloadJdFile(requirement.id);
  const input = useRef<HTMLInputElement>(null);
  const file = requirement.jdFile;

  const onChoose = (event: React.ChangeEvent<HTMLInputElement>) => {
    const chosen = event.target.files?.[0];
    event.target.value = "";
    if (!chosen) return;
    const problem = jdFileProblem(chosen);
    if (problem) return void toast.error(problem);
    upload.mutate({ id: requirement.id, file: chosen }, {
      onSuccess: () => toast.success(file ? "JD file replaced." : "JD file added."),
      onError: (e) => toast.error(errorMessage(e)),
    });
  };

  return (
    <section aria-labelledby="jd-file-heading" className="grid gap-2">
      <h3 id="jd-file-heading" className="text-sm font-semibold">
        JD file
      </h3>
      {file ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border p-3">
          <div className="min-w-0">
            <p className="truncate text-sm font-medium">{file.fileName}</p>
            <p className="text-xs text-muted-foreground">
              {formatFileSize(file.sizeBytes)} · uploaded {formatDateTime(file.uploadedAt)}
            </p>
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={download.isPending}
            onClick={() =>
              download.mutate(undefined, {
                onSuccess: (blob) => saveBlob(blob, file.fileName),
                onError: (e) => toast.error(errorMessage(e)),
              })
            }
          >
            <Download /> Download
          </Button>
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">No JD file yet.</p>
      )}
      {canWrite && (
        <div>
          <input ref={input} id="jd-file-input" type="file" accept={JD_FILE_ACCEPT} className="sr-only" aria-label="JD file" onChange={onChoose} />
          <Button type="button" variant="outline" size="sm" disabled={upload.isPending} onClick={() => input.current?.click()}>
            <Upload /> {upload.isPending ? "Uploading…" : file ? "Replace JD file" : "Upload JD file"}
          </Button>
          <p className="mt-1 text-xs text-muted-foreground">PDF, DOC or DOCX, up to 2 MB.</p>
        </div>
      )}
    </section>
  );
}
