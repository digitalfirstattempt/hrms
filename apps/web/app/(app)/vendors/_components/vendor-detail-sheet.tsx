"use client";

import { canManage, canViewVendorOnboarding, canWorkVendorDocRequests, canWriteVendors, VENDOR_REGISTRATION_SOURCE_LABEL, VENDOR_SPECIALTY_LABEL } from "@fa/shared";
import { Archive, ListChecks, Pencil, ScrollText } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { toast } from "sonner";
import { ArchiveDialog } from "@/components/patterns/archive-dialog";
import { LoadError } from "@/components/patterns/load-error";
import { Button, buttonVariants } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { vendorCode } from "@/lib/codes";
import { errorMessage } from "@/lib/api/errors";
import { formatDateTime } from "@/lib/datetime";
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

/** One vendor in a right-hand sheet: every field. Edit and archive for the Owner and Managers. */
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
      <SheetContent className="overflow-y-auto data-[side=right]:w-full data-[side=right]:sm:max-w-lg">
        {vendorId && <VendorDetail key={vendorId} vendorId={vendorId} onClose={() => onOpenChange(false)} onEdit={onEdit} />}
      </SheetContent>
    </Sheet>
  );
}

function VendorDetail({ vendorId, onClose, onEdit }: { vendorId: string; onClose: () => void; onEdit: (vendor: Vendor) => void }) {
  const me = useCurrentUser();
  const { data: vendor, error } = useVendor(vendorId);
  const archive = useArchiveVendor();
  const [confirming, setConfirming] = useState(false);

  if (error) {
    return (
      <>
        <SheetHeader>
          <SheetTitle>Vendor</SheetTitle>
          <SheetDescription className="sr-only">The vendor could not be loaded.</SheetDescription>
        </SheetHeader>
        <div className="mx-4">
          <LoadError error={error} compact />
        </div>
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
        <div className="grid gap-2 px-4">
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-8" />
          ))}
        </div>
      </>
    );
  }

  const archived = vendor.archivedAt !== null;
  const canWrite = canWriteVendors(me.role) && !archived;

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

  const fields: [string, React.ReactNode][] = [
    ["Contact person", vendor.contactName],
    ["Phone", <span key="phone" className="tabular">{vendor.contactPhone}</span>],
    ["Email", vendor.contactEmail],
    ["Alternate mobile", vendor.alternatePhone && <span key="alt" className="tabular">{vendor.alternatePhone}</span>],
    ["Registered address", vendor.registeredAddress],
    ["Base city", vendor.city],
    ["Base state", vendor.baseState],
    ["Base PIN", vendor.basePin && <span key="pin" className="tabular">{vendor.basePin}</span>],
    ["Working in", vendor.workingLocations.length > 0 ? vendor.workingLocations.map((l) => `${l.city}, ${l.state}`).join("; ") : null],
    ["Source", VENDOR_REGISTRATION_SOURCE_LABEL[vendor.registrationSource]],
    ["GSTIN", vendor.gstin && <span className="font-mono">{vendor.gstin}</span>],
    [
      "Payout terms",
      describePayoutTerms({ kind: vendor.payoutKind, basisPoints: vendor.payoutBasisPoints, flatPaise: vendor.payoutFlatPaise, days: vendor.payoutDays }) ??
        "No payout terms yet. Edit the vendor to set them; until then no payout is raised.",
    ],
    ["Payout note", vendor.payoutTerms],
    ["Replacement period", formatReplacementDays(vendor.replacementDays)],
    ["Specialties", vendor.specialties.length > 0 ? vendor.specialties.map((s) => VENDOR_SPECIALTY_LABEL[s]).join(", ") : null],
    ["Preferred cities", vendor.preferredCities.length > 0 ? vendor.preferredCities.join(", ") : null],
    ["Sourcing capacity", formatSourcingCapacity(vendor.sourcingCapacity)],
    ["Manager", vendor.owner.id === me.id ? `${vendor.owner.name} (you)` : vendor.owner.name],
    ["Candidates", <span key="count" className="tabular">{vendor.candidatesCount}</span>],
    ["Added", formatDateTime(vendor.createdAt)],
  ];

  return (
    <>
      <SheetHeader className="pr-12">
        <p className="font-mono text-xs text-muted-foreground">{vendorCode(vendor.code)}</p>
        <div className="flex flex-wrap items-center gap-2">
          <SheetTitle>{vendor.name}</SheetTitle>
          <VendorStatusBadge status={vendor.status} />
          <VendorVerificationBadge status={vendor.verificationStatus} />
          <VendorAgreementBadge state={vendor.agreementState} />
        </div>
        <SheetDescription>{vendor.city}</SheetDescription>
        <div className="mt-2 flex flex-wrap gap-2">
          <Link href={`/vendors/statement?vendor=${vendor.id}`} className={buttonVariants({ variant: "outline", size: "sm" })}>
            <ScrollText /> Statement
          </Link>
          {canViewVendorOnboarding(me.role) && (
            <Link href={`/vendors/onboarding?open=${vendor.id}`} className={buttonVariants({ variant: "outline", size: "sm" })}>
              <ListChecks /> Onboarding
            </Link>
          )}
          {canWrite && (
            <>
              <Button type="button" variant="outline" size="sm" onClick={() => onEdit(vendor)}>
                <Pencil /> Edit
              </Button>
              <Button type="button" variant="outline" size="sm" onClick={() => setConfirming(true)}>
                <Archive /> Archive
              </Button>
            </>
          )}
        </div>
      </SheetHeader>
      <div className="grid grid-cols-[minmax(0,1fr)] gap-6 px-4 pb-6">
        {vendor.archivedAt && (
          <p className="rounded-md bg-muted px-3 py-2 text-sm text-muted-foreground">
            Archived on {formatDateTime(vendor.archivedAt)}. It is hidden from the list and can no longer be edited.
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
        {canWriteVendors(me.role) && <VendorRecruiter vendor={vendor} canWrite={canWrite} />}
        {canManage(me.role) && <VendorCovers vendor={vendor} canSet={canWrite && vendor.recruiter !== null} />}
        <VendorVerification vendor={vendor} canWrite={canWrite} />
        <VendorAllDocuments vendor={vendor} canWrite={canWrite} canSeeArchived={canWorkVendorDocRequests(me.role)} />
        <VendorDocumentRequests vendor={vendor} canWrite={canWrite} />
        <VendorIdentity vendor={vendor} canWrite={canWrite} />
        <VendorCapsSection vendor={vendor} />
        <VendorPayouts vendorId={vendor.id} />
        <VendorCommercial vendor={vendor} canWrite={canWrite} />
        <VendorAgreement vendor={vendor} canWrite={canWrite} />
        <VendorDocuments vendor={vendor} canWrite={canWrite} />
        {/* Shared jobs name their clients, and Accounts has no requirements to see: Owner and Managers only. */}
        {canWriteVendors(me.role) && <VendorRequirements vendor={vendor} canWrite={canWrite} />}
        <VendorLogin vendor={vendor} canWrite={canWrite} />
        {/* Seat names and emails are the vendor's staff: Owner and Managers only (the API refuses the rest). */}
        {canWriteVendors(me.role) && <VendorSeats vendor={vendor} canWrite={canWrite} />}
        <VendorSuspension vendor={vendor} canWrite={canWrite} />
      </div>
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
