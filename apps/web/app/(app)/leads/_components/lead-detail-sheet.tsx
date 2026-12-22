"use client";

import { LEAD_SOURCE_LABEL } from "@fa/shared";
import { Archive, Briefcase, Pencil, UserCheck } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { DetailList, type DetailItem } from "@/components/patterns/detail-list";
import { ArchiveDialog } from "@/components/patterns/archive-dialog";
import { LoadError } from "@/components/patterns/load-error";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Sheet, SheetBody, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { errorMessage } from "@/lib/api/errors";
import { candidateCode } from "@/lib/codes";
import { formatDateTime } from "@/lib/datetime";
import { formatExperience } from "@/lib/experience";
import { useCan } from "@/lib/permissions";
import { useCurrentUser } from "@/lib/session";
import { useArchiveLead, useConvertLead, useLead, type Lead } from "./queries";
import { LeadStatusBadge } from "./lead-status-badge";

/** One lead in a centered dialog: every field, and edit, convert to candidate and archive while it is active. */
export function LeadDetailSheet({
  leadId,
  onOpenChange,
  onEdit,
  onAssign,
}: {
  leadId: string | null;
  onOpenChange: (open: boolean) => void;
  onEdit: (lead: Lead) => void;
  onAssign: (lead: Lead) => void;
}) {
  return (
    <Sheet open={leadId !== null} onOpenChange={onOpenChange}>
      <SheetContent size="lg">
        {leadId && <LeadDetail key={leadId} leadId={leadId} onClose={() => onOpenChange(false)} onEdit={onEdit} onAssign={onAssign} />}
      </SheetContent>
    </Sheet>
  );
}

function LeadDetail({ leadId, onClose, onEdit, onAssign }: { leadId: string; onClose: () => void; onEdit: (lead: Lead) => void; onAssign: (lead: Lead) => void }) {
  const me = useCurrentUser();
  const canEdit = useCan("leads", "edit");
  // Converting writes a candidate too, so it needs both (the API asks for both).
  const canConvert = useCan("candidates", "create") && canEdit;
  const canAssign = useCan("leads", "assign");
  const canArchive = useCan("leads", "delete");
  const { data: lead, error } = useLead(leadId);
  const archive = useArchiveLead();
  const convert = useConvertLead();
  const [confirm, setConfirm] = useState<"archive" | "convert" | null>(null);

  if (error) {
    return (
      <>
        <SheetHeader>
          <SheetTitle>Lead</SheetTitle>
          <SheetDescription className="sr-only">The lead could not be loaded.</SheetDescription>
        </SheetHeader>
        <SheetBody>
          <LoadError error={error} compact />
        </SheetBody>
      </>
    );
  }
  if (!lead) {
    return (
      <>
        <SheetHeader>
          <SheetTitle className="sr-only">Loading lead</SheetTitle>
          <SheetDescription className="sr-only">Loading the lead.</SheetDescription>
          <Skeleton className="h-6 w-48" />
        </SheetHeader>
        <SheetBody className="gap-2">
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-8" />
          ))}
        </SheetBody>
      </>
    );
  }

  const active = lead.archivedAt === null;
  const open = active && lead.candidate === null;
  const who = (person: { id: string; name: string }) => (person.id === me.id ? `${person.name} (you)` : person.name);

  const onArchive = () => {
    archive.mutate(lead.id, {
      onSuccess: (saved) => {
        toast.success(`${saved.name} archived.`);
        setConfirm(null);
        onClose();
      },
      onError: (e) => toast.error(errorMessage(e)),
    });
  };

  const onConvert = () => {
    convert.mutate(lead.id, {
      onSuccess: (saved) => {
        toast.success(saved.candidate ? `${saved.name} saved to candidate ${candidateCode(saved.candidate.code)}.` : `${saved.name} converted.`);
        setConfirm(null);
      },
      onError: (e) => {
        toast.error(errorMessage(e));
        setConfirm(null);
      },
    });
  };

  const fields: DetailItem[] = [
    { label: "Mobile", value: lead.phone, mono: true },
    { label: "Email", value: lead.email },
    { label: "Source", value: LEAD_SOURCE_LABEL[lead.source] },
    { label: "Skills", value: lead.skills },
    { label: "Experience", value: formatExperience(lead.experienceMonths) },
    { label: "Location", value: lead.location },
    { label: "Added", value: `${formatDateTime(lead.createdAt)} by ${who(lead.owner)}` },
  ];

  return (
    <>
      <SheetHeader>
        <div className="flex flex-wrap items-center gap-2">
          <SheetTitle>{lead.name}</SheetTitle>
          <LeadStatusBadge lead={lead} />
        </div>
        <SheetDescription>{[LEAD_SOURCE_LABEL[lead.source], lead.location].filter(Boolean).join(" · ")}</SheetDescription>
        {open && (
          <div className="mt-2 flex flex-wrap gap-2">
            {canConvert && (
              <Button type="button" size="sm" onClick={() => setConfirm("convert")}>
                <UserCheck /> Convert to candidate
              </Button>
            )}
            {canAssign && (
              <Button type="button" variant="outline" size="sm" onClick={() => onAssign(lead)}>
                <Briefcase /> Assign to requirement
              </Button>
            )}
            {canEdit && (
              <Button type="button" variant="outline" size="sm" onClick={() => onEdit(lead)}>
                <Pencil /> Edit
              </Button>
            )}
            {canArchive && (
              <Button type="button" variant="outline" size="sm" onClick={() => setConfirm("archive")}>
                <Archive /> Archive
              </Button>
            )}
          </div>
        )}
        {active && lead.candidate && (
          <div className="mt-2 flex flex-wrap gap-2">
            {canAssign && (
              <Button type="button" size="sm" onClick={() => onAssign(lead)}>
                <Briefcase /> Assign to requirement
              </Button>
            )}
            {canArchive && (
              <Button type="button" variant="outline" size="sm" onClick={() => setConfirm("archive")}>
                <Archive /> Archive
              </Button>
            )}
          </div>
        )}
      </SheetHeader>
      <SheetBody>
        {lead.archivedAt && (
          <p className="rounded-md bg-muted px-3 py-2 text-sm text-muted-foreground">
            Archived on {formatDateTime(lead.archivedAt)}. It is hidden from the list and can no longer be changed.
          </p>
        )}
        {lead.candidate && lead.convertedAt && lead.convertedBy && (
          <p className="rounded-md bg-success-soft px-3 py-2 text-sm text-success">
            Converted into candidate <span className="font-mono">{candidateCode(lead.candidate.code)}</span> on {formatDateTime(lead.convertedAt)} by{" "}
            {who(lead.convertedBy)}. Edit their details in Candidates.
          </p>
        )}
        <DetailList items={fields} />
        <section aria-labelledby="notes-heading" className="grid gap-2">
          <h3 id="notes-heading" className="text-sm font-semibold">
            Notes
          </h3>
          {lead.notes ? <p className="text-sm break-words whitespace-pre-line">{lead.notes}</p> : <p className="text-sm text-muted-foreground">No notes yet.</p>}
        </section>
      </SheetBody>
      <Dialog open={confirm === "convert"} onOpenChange={(isOpen) => !isOpen && setConfirm(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Convert {lead.name} into a candidate?</DialogTitle>
            <DialogDescription>
              A new candidate is yours, with this name, mobile number, email, experience, location, skills and notes. If the mobile number or email is
              already a candidate you can work on (edit), the lead joins that candidate and its owner and details stay; any other match is refused. The
              lead stays here, marked as a candidate.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setConfirm(null)}>
              Cancel
            </Button>
            <Button type="button" disabled={convert.isPending} onClick={onConvert}>
              {convert.isPending ? "Converting…" : "Convert to candidate"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <ArchiveDialog
        open={confirm === "archive"}
        onOpenChange={(isOpen) => !isOpen && setConfirm(null)}
        title={`Archive ${lead.name}?`}
        description={
          lead.candidate
            ? "The lead leaves the list. The candidate it became stays in Candidates."
            : "The lead leaves the list and can no longer be edited or converted. Its mobile number stays taken by this lead."
        }
        confirmLabel="Archive lead"
        pending={archive.isPending}
        onConfirm={onArchive}
      />
    </>
  );
}
