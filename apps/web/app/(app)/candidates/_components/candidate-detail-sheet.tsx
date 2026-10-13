"use client";

import { Archive, Download, Pencil } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { ArchiveDialog } from "@/components/patterns/archive-dialog";
import { LoadError } from "@/components/patterns/load-error";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { errorMessage } from "@/lib/api/errors";
import { candidateCode, vendorCode } from "@/lib/codes";
import { formatDateTime } from "@/lib/datetime";
import { formatExperience } from "@/lib/experience";
import { formatPaise } from "@/lib/money";
import { useCurrentUser } from "@/lib/session";
import { useArchiveCandidate, useCandidate, useDownloadResume, type Candidate } from "./queries";

/** One candidate in a right-hand sheet: every field, the resume, edit and archive. */
export function CandidateDetailSheet({
  candidateId,
  onOpenChange,
  onEdit,
}: {
  candidateId: string | null;
  onOpenChange: (open: boolean) => void;
  onEdit: (candidate: Candidate) => void;
}) {
  return (
    <Sheet open={candidateId !== null} onOpenChange={onOpenChange}>
      <SheetContent className="overflow-y-auto data-[side=right]:w-full data-[side=right]:sm:max-w-lg">
        {candidateId && <CandidateDetail key={candidateId} candidateId={candidateId} onClose={() => onOpenChange(false)} onEdit={onEdit} />}
      </SheetContent>
    </Sheet>
  );
}

function formatSize(bytes: number) {
  return bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function CandidateDetail({ candidateId, onClose, onEdit }: { candidateId: string; onClose: () => void; onEdit: (candidate: Candidate) => void }) {
  const me = useCurrentUser();
  const { data: candidate, error } = useCandidate(candidateId);
  const archive = useArchiveCandidate();
  const download = useDownloadResume();
  const [confirming, setConfirming] = useState(false);

  if (error) {
    return (
      <>
        <SheetHeader>
          <SheetTitle>Candidate</SheetTitle>
          <SheetDescription className="sr-only">The candidate could not be loaded.</SheetDescription>
        </SheetHeader>
        <div className="mx-4">
          <LoadError error={error} compact />
        </div>
      </>
    );
  }
  if (!candidate) {
    return (
      <>
        <SheetHeader>
          <SheetTitle className="sr-only">Loading candidate</SheetTitle>
          <SheetDescription className="sr-only">Loading the candidate.</SheetDescription>
          <Skeleton className="h-6 w-48" />
        </SheetHeader>
        <div className="grid gap-2 px-4">
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-8" />
          ))}
        </div>
      </>
    );
  }

  const archived = candidate.archivedAt !== null;

  const onArchive = () => {
    archive.mutate(candidate.id, {
      onSuccess: (saved) => {
        toast.success(`${saved.name} archived.`);
        setConfirming(false);
        onClose();
      },
      onError: (e) => toast.error(errorMessage(e)),
    });
  };

  const onDownload = (fileName: string) => {
    download.mutate(candidate.id, {
      onSuccess: (blob) => {
        const url = URL.createObjectURL(blob);
        const link = document.createElement("a");
        link.href = url;
        link.download = fileName;
        link.click();
        URL.revokeObjectURL(url);
      },
      onError: (e) => toast.error(errorMessage(e)),
    });
  };

  const fields: [string, React.ReactNode][] = [
    ["Phone", <span key="phone" className="tabular">{candidate.phone}</span>],
    ["Email", candidate.email],
    ["Current company", candidate.currentCompany],
    ["Experience", formatExperience(candidate.experienceMonths)],
    ["Current CTC", candidate.currentCtcPaise === null ? null : <span key="cur" className="tabular">{formatPaise(candidate.currentCtcPaise)}</span>],
    ["Expected CTC", candidate.expectedCtcPaise === null ? null : <span key="exp" className="tabular">{formatPaise(candidate.expectedCtcPaise)}</span>],
    [
      "Notice period",
      candidate.noticePeriodDays === null ? null : candidate.noticePeriodDays === 0 ? "Can join at once" : `${candidate.noticePeriodDays} days`,
    ],
    ["Location", candidate.currentLocation],
    ["Education", candidate.education],
    ["Two-wheeler", candidate.ownsTwoWheeler === null ? null : candidate.ownsTwoWheeler ? "Yes" : "No"],
    ["Owner", candidate.owner.id === me.id ? `${candidate.owner.name} (you)` : candidate.owner.name],
    ["Vendor", candidate.vendor && `${candidate.vendor.name} (${vendorCode(candidate.vendor.code)})`],
    ["Remark for the vendor", candidate.vendor && candidate.vendorRemark],
    ["Notes", candidate.notes],
    ["Added", formatDateTime(candidate.createdAt)],
  ];

  return (
    <>
      <SheetHeader className="pr-12">
        <p className="font-mono text-xs text-muted-foreground">{candidateCode(candidate.code)}</p>
        <SheetTitle>{candidate.name}</SheetTitle>
        <SheetDescription>{[candidate.currentCompany, candidate.currentLocation].filter(Boolean).join(" · ") || "Candidate details."}</SheetDescription>
        {!archived && (
          <div className="mt-2 flex gap-2">
            <Button type="button" variant="outline" size="sm" onClick={() => onEdit(candidate)}>
              <Pencil /> Edit
            </Button>
            <Button type="button" variant="outline" size="sm" onClick={() => setConfirming(true)}>
              <Archive /> Archive
            </Button>
          </div>
        )}
      </SheetHeader>
      <div className="grid grid-cols-[minmax(0,1fr)] gap-6 px-4 pb-6">
        {candidate.archivedAt && (
          <p className="rounded-md bg-muted px-3 py-2 text-sm text-muted-foreground">
            Archived on {formatDateTime(candidate.archivedAt)}. They are hidden from the list and can no longer be edited.
          </p>
        )}
        <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2 text-sm">
          {fields.map(([label, value]) => (
            <div key={label} className="contents">
              <dt className="text-muted-foreground">{label}</dt>
              <dd className="break-words whitespace-pre-line">{value ?? <span className="text-muted-foreground">—</span>}</dd>
            </div>
          ))}
        </dl>
        <section aria-labelledby="resume-heading" className="grid gap-2">
          <h3 id="resume-heading" className="text-sm font-medium">
            Resume
          </h3>
          {candidate.resume ? (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2 text-sm">
              <div className="min-w-0">
                <p className="truncate font-medium">{candidate.resume.fileName}</p>
                <p className="text-xs text-muted-foreground">
                  {formatSize(candidate.resume.sizeBytes)} · uploaded {formatDateTime(candidate.resume.uploadedAt)}
                </p>
              </div>
              <Button type="button" variant="outline" size="sm" disabled={download.isPending} onClick={() => onDownload(candidate.resume?.fileName ?? "resume")}>
                <Download /> Download
              </Button>
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">No resume yet. Use Edit to add one.</p>
          )}
        </section>
      </div>
      <ArchiveDialog
        open={confirming}
        onOpenChange={setConfirming}
        title={`Archive ${candidate.name}?`}
        description="They leave the candidates list and can no longer be edited. Their history stays."
        confirmLabel="Archive candidate"
        pending={archive.isPending}
        onConfirm={onArchive}
      />
    </>
  );
}
