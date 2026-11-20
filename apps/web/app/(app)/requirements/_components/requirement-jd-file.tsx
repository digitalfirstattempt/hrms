"use client";

import { Download, Trash2, Upload } from "lucide-react";
import { useRef, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { errorMessage } from "@/lib/api/errors";
import { formatDateTime } from "@/lib/datetime";
import { formatFileSize } from "@/lib/file-size";
import { RESUME_ACCEPT, RESUME_MAX_BYTES } from "@/lib/resume-file";
import { saveBlob } from "@/lib/save-blob";
import { useDownloadJdFile, useRemoveJdFile, useUploadJdFile, type Requirement } from "./queries";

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
 * The JD file (T-2151, Excel FLOW-012): every reader downloads it; `canWrite` roles (Owner, Manager) add, replace or
 * remove it (T-2151b) on a requirement that is not archived. The API checks the type, the 2 MB limit and the plan's
 * storage, and logs every change. Vendors the job is shared with download it from the portal (D-22151b).
 */
export function RequirementJdFile({ requirement, canWrite }: { requirement: Requirement; canWrite: boolean }) {
  const upload = useUploadJdFile();
  const download = useDownloadJdFile(requirement.id);
  const remove = useRemoveJdFile(requirement.id);
  const [confirming, setConfirming] = useState(false);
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

  const onRemove = () =>
    remove.mutate(undefined, {
      onSuccess: () => {
        toast.success("JD file removed.");
        setConfirming(false);
      },
      onError: (e) => toast.error(errorMessage(e)),
    });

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
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="outline" size="sm" disabled={upload.isPending} onClick={() => input.current?.click()}>
              <Upload /> {upload.isPending ? "Uploading…" : file ? "Replace JD file" : "Upload JD file"}
            </Button>
            {file && (
              <Button type="button" variant="ghost" size="sm" disabled={remove.isPending} onClick={() => setConfirming(true)}>
                <Trash2 /> Remove JD file
              </Button>
            )}
          </div>
          <p className="mt-1 text-xs text-muted-foreground">PDF, DOC or DOCX, up to 2 MB.</p>
        </div>
      )}
      <Dialog open={confirming} onOpenChange={setConfirming}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Remove the JD file?</DialogTitle>
            <DialogDescription>
              {file?.fileName} is deleted. Staff and vendors can no longer download it. The job text stays, and the change shows in the history.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setConfirming(false)}>
              Cancel
            </Button>
            <Button type="button" variant="destructive" disabled={remove.isPending} onClick={onRemove}>
              {remove.isPending ? "Removing…" : "Remove"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
}
