"use client";

import { ageOn, CANDIDATE_GENDER_LABEL, CANDIDATE_SOURCE_LABEL, canLogCandidatePrivacy, canSeeVendorSeats, canMergeCandidates, canNoteCandidate, canReengage, canWhatsAppCandidate, JOINING_READ_ROLES } from "@fa/shared";
import { Archive, Columns3, Download, MessageCircle, Pencil } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { toast } from "sonner";
import { ArchiveDialog } from "@/components/patterns/archive-dialog";
import { DetailList, type DetailItem } from "@/components/patterns/detail-list";
import { ErrorNote } from "@/components/patterns/error-note";
import { LoadError } from "@/components/patterns/load-error";
import { StageBadge } from "@/components/patterns/status-badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Sheet, SheetBody, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { errorMessage } from "@/lib/api/errors";
import { candidateCode, vendorCode } from "@/lib/codes";
import { saveBlob } from "@/lib/save-blob";
import { formatBusinessDay, formatDateTime, todayInIndia } from "@/lib/datetime";
import { useCandidateFields } from "@/lib/candidate-fields";
import { formatExperience } from "@/lib/experience";
import { formatFileSize } from "@/lib/file-size";
import { formatPaise } from "@/lib/money";
import { useCurrentUser } from "@/lib/session";
import { WHATSAPP_MESSAGE_MAX, whatsappLink } from "@/lib/whatsapp";
import { AddToRequirementAction } from "./add-to-requirement-action";
import { CandidateHistory } from "./candidate-history";
import { CandidateInterviews } from "./candidate-interviews";
import { CandidateJoinings } from "./candidate-joinings";
import { CandidateLineup } from "./candidate-lineup";
import { CandidatePayouts, canSeeCandidatePayouts } from "./candidate-payouts";
import { CandidateContacts } from "./candidate-contacts";
import { CandidateMerge } from "./candidate-merge";
import { CandidateReassign } from "./candidate-reassign";
import { customValueLabel } from "@/lib/custom-fields";
import { CandidateNotes } from "./candidate-notes";
import { CandidatePrivacy } from "./candidate-privacy";
import { useArchiveCandidate, useCandidate, useCandidateSubmissions, useDownloadResume, type Candidate } from "./queries";

/**
 * The profile's tabs (T-809, F-028; NEW-022 names, T-1655): the fields and resume, the stage history, interview tracking,
 * the line-up sheet, joining & onboarding (with drops and replacement cases), payout & incentive tracking, then notes,
 * contacts, privacy and merge. Adding a candidate is the list page's Add candidate; intake is the Applications view.
 */
const TABS = [
  { value: "details", label: "Details" },
  { value: "history", label: "History" },
  { value: "interviews", label: "Interview tracking" },
  { value: "lineup", label: "Line-up sheet" },
  { value: "joining", label: "Joining & onboarding" },
  { value: "payouts", label: "Payout & incentive" },
  { value: "notes", label: "Notes" },
  { value: "contacts", label: "Contacts" },
  { value: "privacy", label: "Privacy" },
  { value: "merge", label: "Merge" },
] as const;

/** One candidate in a centered dialog, in tabs: every field and the resume, the history, the interviews and the notes; edit and archive in the header. */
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
      <SheetContent size="xl">
        {candidateId && <CandidateDetail key={candidateId} candidateId={candidateId} onClose={() => onOpenChange(false)} onEdit={onEdit} />}
      </SheetContent>
    </Sheet>
  );
}

/** Where the candidate is in the pipeline: their latest submissions and a link to the board filtered to them (T-038). */
/** " (30 years)" for a birth date, "" when the age cannot be worked out. */
function ageLabel(dateOfBirth: string): string {
  const age = ageOn(dateOfBirth, todayInIndia());
  return age === null ? "" : ` (${age} ${age === 1 ? "year" : "years"})`;
}

function PipelineSection({ candidateId }: { candidateId: string }) {
  const { data, error } = useCandidateSubmissions(candidateId);
  return (
    <section aria-labelledby="pipeline-heading" className="grid gap-2">
      <h3 id="pipeline-heading" className="text-sm font-medium">
        Pipeline
      </h3>
      {error ? (
        <ErrorNote>{errorMessage(error)}</ErrorNote>
      ) : !data ? (
        <Skeleton className="h-12" />
      ) : data.total === 0 ? (
        <p className="text-sm text-muted-foreground">Not put forward for any requirement yet.</p>
      ) : (
        <>
          <ul className="grid gap-2">
            {data.items.map((s) => (
              <li key={s.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2 text-sm">
                <div className="min-w-0">
                  <p className="truncate font-medium">{s.requirement.title}</p>
                  <p className="truncate text-xs text-muted-foreground">{s.requirement.client.name}</p>
                </div>
                <StageBadge stage={s.stage} />
              </li>
            ))}
          </ul>
          {data.total > data.items.length && (
            <p className="text-xs text-muted-foreground">
              Showing the latest {data.items.length} of {data.total}.
            </p>
          )}
          <Button asChild variant="outline" size="sm" className="w-fit">
            <Link href={`/candidates/pipeline?candidate=${candidateId}`}>
              <Columns3 /> View on the board
            </Link>
          </Button>
        </>
      )}
    </section>
  );
}

/** Opens a WhatsApp chat with the candidate, with an optional starting message (T-793, F-030). A `wa.me` link, nothing is sent from here. */
function WhatsAppAction({ phone }: { phone: string }) {
  const [message, setMessage] = useState("");
  const link = whatsappLink(phone, message);
  if (!link) return null;
  return (
    <section aria-labelledby="whatsapp-heading" className="grid gap-2">
      <h3 id="whatsapp-heading" className="text-sm font-medium">
        WhatsApp
      </h3>
      <div className="flex flex-col gap-2 sm:flex-row">
        <Input
          value={message}
          onChange={(event) => setMessage(event.target.value)}
          maxLength={WHATSAPP_MESSAGE_MAX}
          placeholder="Starting message (optional)"
          aria-label="Starting message"
        />
        <Button asChild variant="outline" className="shrink-0">
          <a href={link} target="_blank" rel="noopener noreferrer">
            <MessageCircle /> Open WhatsApp
          </a>
        </Button>
      </div>
    </section>
  );
}

function CandidateDetail({ candidateId, onClose, onEdit }: { candidateId: string; onClose: () => void; onEdit: (candidate: Candidate) => void }) {
  const me = useCurrentUser();
  const { data: candidate, error } = useCandidate(candidateId);
  const customFields = useCandidateFields();
  const archive = useArchiveCandidate();
  const download = useDownloadResume();
  const [confirming, setConfirming] = useState(false);
  const [tab, setTab] = useState<string>(TABS[0].value);

  if (error) {
    return (
      <>
        <SheetHeader>
          <SheetTitle>Candidate</SheetTitle>
          <SheetDescription className="sr-only">The candidate could not be loaded.</SheetDescription>
        </SheetHeader>
        <SheetBody>
          <LoadError error={error} compact />
        </SheetBody>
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
        <SheetBody className="gap-2">
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-8" />
          ))}
        </SheetBody>
      </>
    );
  }

  const archived = candidate.archivedAt !== null;
  const canNote = canNoteCandidate(me.role);
  const canJoining = JOINING_READ_ROLES.some((r) => r === me.role);
  const canPrivacy = canLogCandidatePrivacy(me.role);
  const canContact = canReengage(me.role);
  const canMerge = canMergeCandidates(me.role);
  const canWhatsApp = canWhatsAppCandidate(me.role);
  const canPayouts = canSeeCandidatePayouts(me.role);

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
      onSuccess: (blob) => saveBlob(blob, fileName),
      onError: (e) => toast.error(errorMessage(e)),
    });
  };

  const contact: DetailItem[] = [
    { label: "Phone", value: <span className="tabular">{candidate.phone}</span> },
    { label: "Email", value: candidate.email },
    { label: "Location", value: candidate.currentLocation },
  ];
  const career: DetailItem[] = [
    { label: "Current company", value: candidate.currentCompany },
    { label: "Experience", value: formatExperience(candidate.experienceMonths) },
    { label: "Current CTC", value: candidate.currentCtcPaise === null ? null : <span className="tabular">{formatPaise(candidate.currentCtcPaise)}</span> },
    { label: "Expected CTC", value: candidate.expectedCtcPaise === null ? null : <span className="tabular">{formatPaise(candidate.expectedCtcPaise)}</span> },
    {
      label: "Notice period",
      value: candidate.noticePeriodDays === null ? null : candidate.noticePeriodDays === 0 ? "Can join at once" : `${candidate.noticePeriodDays} days`,
    },
    { label: "Sector", value: candidate.sector },
    { label: "Education", value: candidate.education },
    { label: "Skills", value: candidate.skills, wide: true },
  ];
  const personal: DetailItem[] = [
    { label: "Date of birth", value: candidate.dateOfBirth === null ? null : <span className="tabular">{`${formatBusinessDay(candidate.dateOfBirth)}${ageLabel(candidate.dateOfBirth)}`}</span> },
    { label: "Gender", value: candidate.gender && CANDIDATE_GENDER_LABEL[candidate.gender] },
    { label: "Two-wheeler", value: candidate.ownsTwoWheeler === null ? null : candidate.ownsTwoWheeler ? "Yes" : "No" },
  ];
  const sourcing: (DetailItem | false)[] = [
    { label: "Owner", value: candidate.owner.id === me.id ? `${candidate.owner.name} (you)` : candidate.owner.name },
    { label: "Source", value: candidate.source && CANDIDATE_SOURCE_LABEL[candidate.source] },
    { label: "Vendor", value: candidate.vendor && `${candidate.vendor.name} (${vendorCode(candidate.vendor.code)})` },
    canSeeVendorSeats(me.role) && { label: "Recruiter seat", value: candidate.vendorSeat?.name },
    { label: "CV shared with", value: candidate.cvSharedWith ?? "Not shared" },
    { label: "Added", value: formatDateTime(candidate.createdAt) },
    { label: "Remark for the vendor", value: candidate.vendor && candidate.vendorRemark, wide: true },
    { label: "Profile note", value: candidate.notes, wide: true },
  ];
  const custom: DetailItem[] = (customFields.data?.items ?? []).map((f) => ({ label: f.label, value: customValueLabel(f, candidate.customFields[f.id]) }));

  return (
    <>
      <SheetHeader>
        <p className="font-mono text-xs text-muted-foreground">{candidateCode(candidate.code)}</p>
        <SheetTitle>{candidate.name}</SheetTitle>
        <SheetDescription>{[candidate.currentCompany, candidate.currentLocation].filter(Boolean).join(" · ") || "Candidate details."}</SheetDescription>
        {!archived && (
          <div className="mt-2 flex flex-wrap gap-2">
            <Button type="button" variant="outline" size="sm" onClick={() => onEdit(candidate)}>
              <Pencil /> Edit
            </Button>
            <Button type="button" variant="outline" size="sm" onClick={() => setConfirming(true)}>
              <Archive /> Archive
            </Button>
            <CandidateReassign candidateId={candidate.id} name={candidate.name} ownerName={candidate.owner.name} />
          </div>
        )}
      </SheetHeader>
      <SheetBody className="gap-4">
        {candidate.archivedAt && (
          <p className="rounded-md bg-muted px-3 py-2 text-sm text-muted-foreground">
            Archived on {formatDateTime(candidate.archivedAt)}. They are hidden from the list and can no longer be edited.
          </p>
        )}
        <Tabs value={tab} onValueChange={setTab}>
          <TabsList className="w-full justify-start overflow-x-auto">
            {TABS.filter(
              (t) =>
                (t.value !== "notes" || canNote) &&
                (t.value !== "joining" || canJoining) &&
                (t.value !== "payouts" || canPayouts) &&
                (t.value !== "contacts" || canContact) &&
                (t.value !== "privacy" || canPrivacy) &&
                (t.value !== "merge" || canMerge),
            ).map((t) => (
              <TabsTrigger key={t.value} value={t.value}>
                {t.label}
              </TabsTrigger>
            ))}
          </TabsList>
          <TabsContent value="details" className="grid grid-cols-[minmax(0,1fr)] gap-6 pt-2">
            <div className="grid grid-cols-[minmax(0,1fr)] gap-6 rounded-lg border p-4">
              <DetailList title="Contact" items={contact} />
              <DetailList title="Career" items={career} />
              <DetailList title="Personal" items={personal} />
              <DetailList title="Sourcing" items={sourcing} />
              <DetailList title="More details" items={custom} />
            </div>
            {canWhatsApp && !archived && <WhatsAppAction phone={candidate.phone} />}
            <AddToRequirementAction candidate={{ id: candidate.id, name: candidate.name }} archived={archived} />
            <PipelineSection candidateId={candidate.id} />
            <section aria-labelledby="resume-heading" className="grid gap-2">
              <h3 id="resume-heading" className="text-sm font-medium">
                Resume
              </h3>
              {candidate.resume ? (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2 text-sm">
                  <div className="min-w-0">
                    <p className="truncate font-medium">{candidate.resume.fileName}</p>
                    <p className="text-xs text-muted-foreground">
                      {formatFileSize(candidate.resume.sizeBytes)} · uploaded {formatDateTime(candidate.resume.uploadedAt)}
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
          </TabsContent>
          <TabsContent value="history" className="pt-2">
            <CandidateHistory candidateId={candidate.id} />
          </TabsContent>
          <TabsContent value="interviews" className="pt-2">
            <CandidateInterviews candidateId={candidate.id} />
          </TabsContent>
          <TabsContent value="lineup" className="pt-2">
            <CandidateLineup candidateId={candidate.id} />
          </TabsContent>
          {canJoining && (
            <TabsContent value="joining" className="pt-2">
              <CandidateJoinings candidateId={candidate.id} />
            </TabsContent>
          )}
          {canPayouts && (
            <TabsContent value="payouts" className="pt-2">
              <CandidatePayouts candidateId={candidate.id} />
            </TabsContent>
          )}
          {canNote && (
            <TabsContent value="notes" className="pt-2">
              <CandidateNotes candidateId={candidate.id} canAdd={!archived} />
            </TabsContent>
          )}
          {canPrivacy && (
            <TabsContent value="privacy" className="pt-2">
              <CandidatePrivacy candidateId={candidate.id} canLog />
            </TabsContent>
          )}
          {canContact && (
            <TabsContent value="contacts" className="pt-2">
              <CandidateContacts candidateId={candidate.id} candidateName={candidate.name} canAdd={!archived} />
            </TabsContent>
          )}
          {canMerge && (
            <TabsContent value="merge" className="pt-2">
              <CandidateMerge candidateId={candidate.id} name={candidate.name} archived={archived} />
            </TabsContent>
          )}
        </Tabs>
      </SheetBody>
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
