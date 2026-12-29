"use client";

import { canWorkVendorDocRequests, canWriteVendors, VENDOR_REGISTRATION_SOURCE_LABEL, VENDOR_SPECIALTY_LABEL } from "@fa/shared";
import { Archive, ListChecks, Pencil, ScrollText } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { toast } from "sonner";
import { ArchiveDialog } from "@/components/patterns/archive-dialog";
import { DetailList, type DetailItem } from "@/components/patterns/detail-list";
import { LoadError } from "@/components/patterns/load-error";
import { Button, buttonVariants } from "@/components/ui/button";
import { Sheet, SheetBody, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { vendorCode } from "@/lib/codes";
import { errorMessage } from "@/lib/api/errors";
import { useCustomFields } from "@/lib/custom-field-list";
import { customValueLabel } from "@/lib/custom-fields";
import { formatDateTime } from "@/lib/datetime";
import { useCan } from "@/lib/permissions";
import { useCurrentUser } from "@/lib/session";
import { describePayoutTerms } from "@/lib/vendor-payouts";
import { formatReplacementDays, formatSourcingCapacity } from "./format";
import { useArchiveVendor, useVendor, type Vendor } from "./queries";
import { VendorCapsSection } from "./vendor-caps-section";
import { VendorAgreement } from "./vendor-agreement";
import { VendorAllDocuments } from "./vendor-all-documents";
import { VendorDocumentRequests } from "./vendor-document-requests";

import { VendorCommercial } from "./vendor-commercial";
import { VendorDocuments } from "./vendor-documents";
import { VendorIdentity } from "./vendor-identity";
import { VendorVerification } from "./vendor-verification";
import { VendorAgreementBadge } from "./vendor-agreement-badge";
import { VendorVerificationBadge } from "./vendor-verification-badge";
import { VendorLogin } from "./vendor-login";
import { VendorCovers } from "./vendor-covers";
import { VendorRecruiter } from "./vendor-recruiter";
import { VendorPayouts } from "./vendor-payouts";
import { VendorRequirements } from "./vendor-requirements";
import { VendorSeats } from "./vendor-seats";
import { VendorStatusBadge } from "./vendor-status-badge";
import { VendorSuspension } from "./vendor-suspension";

/** One vendor in a centered dialog: its fields in groups, then its sections. Edit and archive for the Owner and Managers. */
export function VendorDetailSheet({
  vendorId,
  onOpenChange,
  onEdit,
}: {
  vendorId: string | null;
  onOpenChange: (open: boolean) => void;
  onEdit: (vendor: Vendor) => void;
}) {
  return (
    <Sheet open={vendorId !== null} onOpenChange={onOpenChange}>
      <SheetContent size="xl">
        {vendorId && <VendorDetail key={vendorId} vendorId={vendorId} onClose={() => onOpenChange(false)} onEdit={onEdit} />}
      </SheetContent>
    </Sheet>
  );
}

function VendorDetail({ vendorId, onClose, onEdit }: { vendorId: string; onClose: () => void; onEdit: (vendor: Vendor) => void }) {
  const me = useCurrentUser();
  const { data: vendor, error } = useVendor(vendorId);
  // The field names, for every role that opens a vendor (Accounts too, D-22425). A hidden field is never listed.
  const customFields = useCustomFields("VENDOR");
  const archive = useArchiveVendor();
  const mayEdit = useCan("vendors", "edit");
  const mayArchive = useCan("vendors", "delete");
  const mayAssign = useCan("vendors", "assign");
  const seesStatement = useCan("vendor_statement", "view");
  const seesOnboarding = useCan("vendor_onboarding", "view");
  const seesRecruiter = useCan("vendor_recruiters", "view");
  const seesCovers = useCan("vendor_covers", "view");
  const seesPapers = useCan("vendor_documents", "view");
  const seesPayouts = useCan("vendor_payouts", "view");
  const seesSeats = useCan("vendor_logins", "view");
  const [confirming, setConfirming] = useState(false);

  if (error) {
    return (
      <>
        <SheetHeader>
          <SheetTitle>Vendor</SheetTitle>
          <SheetDescription className="sr-only">The vendor could not be loaded.</SheetDescription>
        </SheetHeader>
        <SheetBody>
          <LoadError error={error} compact />
        </SheetBody>
      </>
    );
  }
  if (!vendor) {
    return (
      <>
        <SheetHeader>
          <SheetTitle className="sr-only">Loading vendor</SheetTitle>
          <SheetDescription className="sr-only">Loading the vendor.</SheetDescription>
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

  const archived = vendor.archivedAt !== null;
  // The sections with their own permission check it themselves: `live` only says the vendor can still change.
  const live = canWriteVendors(me.role) && !archived;
  const canWrite = mayEdit && live;

  const onArchive = () => {
    archive.mutate(vendor.id, {
      onSuccess: (saved) => {
        toast.success(`${saved.name} archived.`);
        setConfirming(false);
        onClose();
      },
      onError: (e) => toast.error(errorMessage(e)),
    });
  };

  const overview: DetailItem[] = [
    { label: "Manager", value: vendor.owner.id === me.id ? `${vendor.owner.name} (you)` : vendor.owner.name },
    { label: "Source", value: VENDOR_REGISTRATION_SOURCE_LABEL[vendor.registrationSource] },
    { label: "Candidates", value: <span className="tabular">{vendor.candidatesCount}</span> },
    { label: "Added", value: formatDateTime(vendor.createdAt) },
    { label: "Sourcing capacity", value: formatSourcingCapacity(vendor.sourcingCapacity) },
    { label: "Specialties", value: vendor.specialties.length > 0 ? vendor.specialties.map((s) => VENDOR_SPECIALTY_LABEL[s]).join(", ") : null },
    { label: "Preferred cities", value: vendor.preferredCities.length > 0 ? vendor.preferredCities.join(", ") : null, wide: true },
  ];
  const contact: DetailItem[] = [
    { label: "Contact person", value: vendor.contactName },
    { label: "Email", value: vendor.contactEmail },
    { label: "Phone", value: <span className="tabular">{vendor.contactPhone}</span> },
    { label: "Alternate mobile", value: vendor.alternatePhone && <span className="tabular">{vendor.alternatePhone}</span> },
  ];
  const location: DetailItem[] = [
    { label: "Base city", value: vendor.city },
    { label: "Base state", value: vendor.baseState },
    { label: "Base PIN", value: vendor.basePin && <span className="tabular">{vendor.basePin}</span> },
    { label: "Working in", value: vendor.workingLocations.length > 0 ? vendor.workingLocations.map((l) => `${l.city}, ${l.state}`).join("; ") : null },
    { label: "Registered address", value: vendor.registeredAddress, wide: true },
  ];
  const payouts: DetailItem[] = [
    {
      label: "Payout terms",
      value:
        describePayoutTerms({ kind: vendor.payoutKind, basisPoints: vendor.payoutBasisPoints, flatPaise: vendor.payoutFlatPaise, days: vendor.payoutDays }) ??
        "No payout terms yet. Edit the vendor to set them; until then a payout is raised only on a job with its own vendor payout.",
      wide: true,
    },
    { label: "Replacement period", value: formatReplacementDays(vendor.replacementDays) },
    { label: "GSTIN", value: vendor.gstin, mono: true },
    { label: "Payout note", value: vendor.payoutTerms, wide: true },
  ];

  const custom: DetailItem[] = (customFields.data?.items ?? []).map((f) => ({ label: f.label, value: customValueLabel(f, vendor.customFields[f.id]), wide: f.type === "TEXTAREA" }));

  return (
    <>
      <SheetHeader>
        <p className="font-mono text-xs text-muted-foreground">{vendorCode(vendor.code)}</p>
        <div className="flex flex-wrap items-center gap-2">
          <SheetTitle>{vendor.name}</SheetTitle>
          <VendorStatusBadge status={vendor.status} />
          <VendorVerificationBadge status={vendor.verificationStatus} />
          <VendorAgreementBadge state={vendor.agreementState} />
        </div>
        <SheetDescription>{vendor.city}</SheetDescription>
        <div className="mt-2 flex flex-wrap gap-2">
          {seesStatement && (
            <Link href={`/vendors/statement?vendor=${vendor.id}`} className={buttonVariants({ variant: "outline", size: "sm" })}>
              <ScrollText /> Statement
            </Link>
          )}
          {seesOnboarding && (
            <Link href={`/vendors/onboarding?open=${vendor.id}`} className={buttonVariants({ variant: "outline", size: "sm" })}>
              <ListChecks /> Onboarding
            </Link>
          )}
          {canWrite && (
            <Button type="button" variant="outline" size="sm" onClick={() => onEdit(vendor)}>
              <Pencil /> Edit
            </Button>
          )}
          {mayArchive && !archived && (
            <Button type="button" variant="outline" size="sm" onClick={() => setConfirming(true)}>
              <Archive /> Archive
            </Button>
          )}
        </div>
      </SheetHeader>
      <SheetBody>
        {vendor.archivedAt && (
          <p className="rounded-md bg-muted px-3 py-2 text-sm text-muted-foreground">
            Archived on {formatDateTime(vendor.archivedAt)}. It is hidden from the list and can no longer be edited.
          </p>
        )}
        <div className="grid grid-cols-[minmax(0,1fr)] gap-6 rounded-lg border p-4">
          <DetailList title="Overview" items={overview} />
          <DetailList title="Contact" items={contact} />
          <DetailList title="Location" items={location} />
          <DetailList title="Payout and tax" items={payouts} />
          <DetailList title="Additional details" items={custom} />
        </div>
        {seesRecruiter && <VendorRecruiter vendor={vendor} canWrite={live} />}
        {seesCovers && <VendorCovers vendor={vendor} canSet={live && vendor.recruiter !== null} />}
        <VendorVerification vendor={vendor} canWrite={canWrite} />
        {seesPapers && <VendorAllDocuments vendor={vendor} canWrite={live} canSeeArchived={canWorkVendorDocRequests(me.role)} />}
        {seesPapers && <VendorDocumentRequests vendor={vendor} canWrite={live} />}
        <VendorIdentity vendor={vendor} canWrite={canWrite} />
        <VendorCapsSection vendor={vendor} />
        {seesPayouts && <VendorPayouts vendorId={vendor.id} />}
        <VendorCommercial vendor={vendor} canWrite={canWrite} />
        <VendorAgreement vendor={vendor} canWrite={canWrite} />
        <VendorDocuments vendor={vendor} canWrite={canWrite} />
        {/* Shared jobs name their clients, and Accounts has no requirements to see: Owner and Managers only. */}
        {mayAssign && <VendorRequirements vendor={vendor} canWrite={!archived} />}
        <VendorLogin vendor={vendor} canWrite={canWrite} />
        {/* Seat names and emails are the vendor's staff: Owner and Managers only (the API refuses the rest). */}
        {seesSeats && <VendorSeats vendor={vendor} canWrite={live} />}
        <VendorSuspension vendor={vendor} canWrite={canWrite} />
      </SheetBody>
      <ArchiveDialog
        open={confirming}
        onOpenChange={setConfirming}
        title={`Archive ${vendor.name}?`}
        description="It leaves the vendors list and can no longer be edited. The candidates it submitted stay, with its name."
        confirmLabel="Archive vendor"
        pending={archive.isPending}
        onConfirm={onArchive}
      />
    </>
  );
}
