"use client";

import {
  canBroadcastToVendors,
  canManage,
  canManageJobApplications,
  canAskReplacementDays,
  canSeeRequirementHistory,
} from "@fa/shared";
import { Archive, ClipboardList, GitBranch, Megaphone, Pencil } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { toast } from "sonner";
import { ArchiveDialog } from "@/components/patterns/archive-dialog";
import { LoadError } from "@/components/patterns/load-error";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { errorMessage } from "@/lib/api/errors";
import { requirementCode } from "@/lib/codes";
import { formatDateTime } from "@/lib/datetime";
import { useCan } from "@/lib/permissions";
import { useCurrentUser } from "@/lib/session";
import { BroadcastFormSheet } from "../../vendors/_components/broadcast-form-sheet";
import { canOpenClientTracker, clientTrackerHref } from "./client-tracker-columns";
import { canAssignRequirements, canWriteRequirements } from "./format";
import { RequirementFacts } from "./requirement-facts";
import { useArchiveRequirement, useRequirement, type Requirement } from "./queries";
import { RequirementAssignments } from "./requirement-assignments";
import { RequirementCovers, RequirementReminderButton } from "./requirement-covers";
import { RequirementChanges } from "./requirement-changes";
import { RequirementHistory } from "./requirement-history";
import { PrescreenQuestions } from "./prescreen-questions";
import { RequirementApplyLink } from "./requirement-apply-link";
import { RequirementApproval } from "./requirement-approval";
import { RequirementFeeTerms } from "./requirement-fee-terms";
import { RequirementJdFile } from "./requirement-jd-file";
import { RequirementStatusRequests } from "./requirement-status-requests";
import { RequirementReplacementDays } from "./requirement-replacement-days";
import { RequirementApprovalBadge } from "./requirement-approval-badge";
import { RequirementPayoutTerms } from "./requirement-payout-terms";
import { RequirementStatusBadge } from "./requirement-status-badge";
import { RequirementVendorResponses } from "./requirement-vendor-responses";
import { RequirementVendorVisibility } from "./requirement-vendor-visibility";
import { RequirementVisibilityAccess } from "./requirement-visibility-access";

/** One requirement in a right-hand sheet: every field and who is assigned. Edit and archive for the Owner and Managers. */
export function RequirementDetailSheet({
  requirementId,
  onOpenChange,
  onEdit,
}: {
  requirementId: string | null;
  onOpenChange: (open: boolean) => void;
  onEdit: (requirement: Requirement) => void;
}) {
  return (
    <Sheet open={requirementId !== null} onOpenChange={onOpenChange}>
      <SheetContent className="overflow-y-auto data-[side=right]:w-full data-[side=right]:sm:max-w-lg">
        {requirementId && (
          <RequirementDetail key={requirementId} requirementId={requirementId} onClose={() => onOpenChange(false)} onEdit={onEdit} />
        )}
      </SheetContent>
    </Sheet>
  );
}

function RequirementDetail({
  requirementId,
  onClose,
  onEdit,
}: {
  requirementId: string;
  onClose: () => void;
  onEdit: (requirement: Requirement) => void;
}) {
  const me = useCurrentUser();
  const { data: req, error } = useRequirement(requirementId);
  const archive = useArchiveRequirement();
  const [confirming, setConfirming] = useState(false);
  const [notifying, setNotifying] = useState(false);
  const canShareVendors = useCan("vendors", "assign");

  if (error) {
    return (
      <>
        <SheetHeader>
          <SheetTitle>Requirement</SheetTitle>
          <SheetDescription className="sr-only">The requirement could not be loaded.</SheetDescription>
        </SheetHeader>
        <div className="mx-4">
          <LoadError error={error} compact />
        </div>
      </>
    );
  }
  if (!req) {
    return (
      <>
        <SheetHeader>
          <SheetTitle className="sr-only">Loading requirement</SheetTitle>
          <SheetDescription className="sr-only">Loading the requirement.</SheetDescription>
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

  const archived = req.archivedAt !== null;
  const canWrite = canWriteRequirements(me.role) && !archived;
  const canAssign = canAssignRequirements(me.role) && !archived;
  // A broadcast is about an open or closed job; one on hold has nothing to announce (D-904).
  const canNotify = canBroadcastToVendors(me.role) && req.status !== "ON_HOLD";

  const onArchive = () => {
    archive.mutate(req.id, {
      onSuccess: (saved) => {
        toast.success(`${saved.title} archived.`);
        setConfirming(false);
        onClose();
      },
      onError: (e) => toast.error(errorMessage(e)),
    });
  };

  return (
    <>
      <SheetHeader className="pr-12">
        <p className="font-mono text-xs text-muted-foreground">{requirementCode(req.code)}</p>
        <div className="flex flex-wrap items-center gap-2">
          <SheetTitle>{req.title}</SheetTitle>
          <RequirementStatusBadge status={req.status} />
          <RequirementApprovalBadge status={req.approvalStatus} />
        </div>
        <SheetDescription>{[req.client.name, req.location].filter(Boolean).join(" · ")}</SheetDescription>
        <div className="mt-2 flex flex-wrap gap-2">
          <Button variant="outline" size="sm" asChild>
            <Link href={`/requirements/${req.id}`}>
              <GitBranch /> Pipeline
            </Link>
          </Button>
          {/* This job's aligned candidates with the client form answers (T-2492, Book1 REQUIREMENTS). */}
          {canOpenClientTracker(me.role) && (
            <Button variant="outline" size="sm" asChild>
              <Link href={clientTrackerHref(req.client.id, req.id)}>
                <ClipboardList /> Client tracker
              </Link>
            </Button>
          )}
          {canWrite && (
            <>
              <Button type="button" variant="outline" size="sm" onClick={() => onEdit(req)}>
                <Pencil /> Edit
              </Button>
              <Button type="button" variant="outline" size="sm" onClick={() => setConfirming(true)}>
                <Archive /> Archive
              </Button>
              {canNotify && (
                <Button type="button" variant="outline" size="sm" onClick={() => setNotifying(true)}>
                  <Megaphone /> Notify vendors
                </Button>
              )}
            </>
          )}
        </div>
      </SheetHeader>
      <div className="grid grid-cols-[minmax(0,1fr)] gap-6 px-4 pb-6">
        {req.archivedAt && (
          <p className="rounded-md bg-muted px-3 py-2 text-sm text-muted-foreground">
            {/* Who archived it is recorded from T-461 on; older archives name no one (D-068). */}
            Archived on {formatDateTime(req.archivedAt)}
            {req.archivedBy && ` by ${req.archivedBy.name}`}. It is hidden from the list and can no longer be edited.
          </p>
        )}
        {/* Grouped facts with empty rows left out, one Fee line (T-2448, CH-22). */}
        <RequirementFacts requirement={req} role={me.role} />
        <section aria-labelledby="description-heading" className="grid gap-2">
          <h3 id="description-heading" className="text-sm font-semibold">
            Job description
          </h3>
          {req.description ? (
            <p className="text-sm break-words whitespace-pre-line">{req.description}</p>
          ) : (
            <p className="text-sm text-muted-foreground">No description yet.</p>
          )}
        </section>
        <RequirementJdFile requirement={req} canWrite={canWrite} />
        {/* Fee roles only: the keys are absent for the rest and the section draws nothing (T-2151, D-2451). */}
        <RequirementFeeTerms requirement={req} archived={archived} />
        {/* The edit log carries the fee, so only the roles that see the fee get it (D-067, D-022). */}
        {canSeeRequirementHistory(me.role) && <RequirementChanges requirementId={req.id} />}
        {/* Assigned before Approval (T-2454, CH-23). */}
        <RequirementAssignments requirement={req} canAssign={canAssign} canCover={canAssignRequirements(me.role) && canManage(me.role) && !archived} canShareVendors={canShareVendors} />
        <RequirementApproval requirement={req} canSubmit={canWrite} archived={archived} />
        {canWrite && <RequirementStatusRequests requirement={req} archived={archived} />}
        {(canWrite || canAskReplacementDays(me.role)) && <RequirementReplacementDays requirement={req} archived={archived} />}
        <RequirementVendorVisibility requirement={req} canEdit={canWrite} />
        {canWrite && req.publishedToVendors && <RequirementVisibilityAccess requirementId={req.id} />}
        {canManageJobApplications(me.role) && <RequirementApplyLink requirementId={req.id} canEdit={!archived} />}
        <RequirementVendorResponses requirementId={req.id} />
        <PrescreenQuestions requirementId={req.id} canEdit={canWrite} />
        {req.assignments.some((a) => a.user.id === me.id) && !archived && <RequirementReminderButton requirementId={req.id} />}
        {canAssignRequirements(me.role) && <RequirementCovers requirement={req} canSet={canManage(me.role) && !archived} />}
        <RequirementPayoutTerms requirement={req} canEdit={canManage(me.role) && !archived} />
        {/* The trail is for the roles that manage assignments; the API refuses it to anyone else. */}
        {canAssignRequirements(me.role) && <RequirementHistory requirementId={req.id} />}
      </div>
      {canNotify && (
        <BroadcastFormSheet
          open={notifying}
          onOpenChange={setNotifying}
          onSent={() => setNotifying(false)}
          prefill={{
            kind: req.status === "CLOSED" ? "JOB_CLOSED" : req.publishedToVendors ? "JOB_UPDATED" : "NEW_JOB",
            job: { id: req.id, title: req.title, detail: `${requirementCode(req.code)} · ${req.client.name}` },
          }}
        />
      )}
      <ArchiveDialog
        open={confirming}
        onOpenChange={setConfirming}
        title={`Archive ${req.title}?`}
        description="It leaves the requirements list and can no longer be edited or assigned. Its history stays."
        confirmLabel="Archive requirement"
        pending={archive.isPending}
        onConfirm={onArchive}
      />
    </>
  );
}
