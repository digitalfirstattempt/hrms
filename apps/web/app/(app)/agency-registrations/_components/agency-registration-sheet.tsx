"use client";

import { AGENCY_REJECTION_REASON_MAX, agencyCode, agencyRegistrationCode } from "@fa/shared";
import { Check, X } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { DetailList, type DetailItem } from "@/components/patterns/detail-list";
import { ErrorNote } from "@/components/patterns/error-note";
import { Field } from "@/components/patterns/field";
import { Form, FormErrorNote } from "@/components/patterns/form";
import { LoadError } from "@/components/patterns/load-error";
import { Button } from "@/components/ui/button";
import { Sheet, SheetBody, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { errorMessage } from "@/lib/api/errors";
import { formatDateTimeWithYear } from "@/lib/datetime";
import { mutateThen } from "@/lib/mutate-then";
import { useAgencyRegistration, useApproveAgencyRegistration, useRejectAgencyRegistration } from "./queries";
import { AgencyRegistrationStatusBadge } from "./status-badge";

type Registration = NonNullable<ReturnType<typeof useAgencyRegistration>["data"]>;

/** One agency request (T-821, D-670): what was typed, the state of its email check, and the decision. */
export function AgencyRegistrationSheet({ id, onClose }: { id: string | null; onClose: () => void }) {
  return (
    <Sheet open={id !== null} onOpenChange={(open) => !open && onClose()}>
      <SheetContent size="lg">{id && <Detail key={id} id={id} />}</SheetContent>
    </Sheet>
  );
}

function Detail({ id }: { id: string }) {
  const { data, isPending, error } = useAgencyRegistration(id);
  if (error) {
    return (
      <>
        <SheetHeader>
          <SheetTitle>Agency request</SheetTitle>
          <SheetDescription className="sr-only">The agency request could not be loaded.</SheetDescription>
        </SheetHeader>
        <SheetBody>
          <LoadError error={error} />
        </SheetBody>
      </>
    );
  }
  if (isPending) {
    return (
      <>
        <SheetHeader>
          <SheetTitle className="sr-only">Agency request</SheetTitle>
          <SheetDescription className="sr-only">Loading the agency request.</SheetDescription>
          <Skeleton className="h-6 w-48" />
        </SheetHeader>
        <SheetBody className="gap-3">
          <Skeleton className="h-8" />
          <Skeleton className="h-32" />
        </SheetBody>
      </>
    );
  }
  return <Body registration={data} />;
}

function Body({ registration: r }: { registration: Registration }) {
  const rows: (DetailItem | false)[] = [
    { label: "Owner", value: r.ownerName },
    { label: "Email", value: r.email },
    { label: "Mobile", value: r.phone && <span className="tabular">{r.phone}</span> },
    { label: "Requested", value: formatDateTimeWithYear(r.createdAt) },
    { label: "Email confirmed", value: r.verifiedAt ? formatDateTimeWithYear(r.verifiedAt) : "Not yet" },
    r.status === "REJECTED" && !!r.rejectionReason && { label: "Reason for rejection", value: r.rejectionReason, wide: true },
  ];
  return (
    <>
      <SheetHeader>
        <SheetTitle>{r.agencyName}</SheetTitle>
        <SheetDescription>
          <span className="font-mono">{agencyRegistrationCode(r.code)}</span>
        </SheetDescription>
      </SheetHeader>
      <SheetBody>
        <div className="flex flex-wrap items-center gap-2">
          <AgencyRegistrationStatusBadge status={r.status} />
          {r.decidedBy && r.decidedAt && (
            <span className="text-xs text-muted-foreground">
              {r.decidedBy.name} · {formatDateTimeWithYear(r.decidedAt)}
            </span>
          )}
        </div>
        {r.status === "APPROVED" && r.agency && (
          <p className="text-sm">
            Workspace <span className="font-medium">{r.agency.name}</span> (<span className="font-mono">{agencyCode(r.agency.code)}</span>) was created. The
            owner signs in with the email and password they chose.
          </p>
        )}
        <DetailList items={rows} />
        {(r.status === "PENDING_APPROVAL" || r.status === "PENDING_VERIFICATION") && <Decision registration={r} />}
      </SheetBody>
    </>
  );
}

function Decision({ registration: r }: { registration: Registration }) {
  const approve = useApproveAgencyRegistration(r.id);
  const reject = useRejectAgencyRegistration(r.id);
  const [rejecting, setRejecting] = useState(false);
  const verified = r.status === "PENDING_APPROVAL";

  const onReject = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const reason = String(new FormData(event.currentTarget).get("reason") ?? "").trim();
    void mutateThen(reject, reason, { onSuccess: () => toast.success("Request rejected.") });
  };

  return (
    <section aria-labelledby="reg-decision" className="grid gap-3">
      <h3 id="reg-decision" className="text-overline text-muted-foreground uppercase">
        Decision
      </h3>
      {!verified && <p className="text-xs text-muted-foreground">The applicant has not confirmed their email, so this request cannot be approved yet. You can still reject it.</p>}
      {!rejecting && (
        <>
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              size="sm"
              disabled={!verified || approve.isPending}
              onClick={() => void mutateThen(approve, undefined, { onSuccess: () => toast.success("Approved. The agency workspace was created.") })}
            >
              <Check /> {approve.isPending ? "Approving…" : "Approve and create workspace"}
            </Button>
            <Button type="button" variant="outline" size="sm" onClick={() => setRejecting(true)}>
              <X /> Reject
            </Button>
          </div>
          {approve.error && (
            <ErrorNote variant="plain" size="xs">
              {errorMessage(approve.error)}
            </ErrorNote>
          )}
        </>
      )}
      {rejecting && (
        <Form error={reject.error} onSubmit={onReject} aria-label="Reject request" className="grid grid-cols-[minmax(0,1fr)] gap-3 rounded-xl border bg-muted/40 p-3">
          <Field id="reason" label="Reason for rejection" required hint="The applicant is emailed this reason.">
            <Textarea id="reason" name="reason" autoFocus required maxLength={AGENCY_REJECTION_REASON_MAX} rows={3} />
          </Field>
          <FormErrorNote />
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" size="sm" onClick={() => setRejecting(false)}>
              Cancel
            </Button>
            <Button type="submit" size="sm" disabled={reject.isPending}>
              {reject.isPending ? "Saving…" : "Reject"}
            </Button>
          </div>
        </Form>
      )}
    </section>
  );
}
