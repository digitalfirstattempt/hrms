"use client";

import { VENDOR_STEP_STATUS_LABEL, VENDOR_TYPE_LABEL, VENDOR_VERIFICATION_STEP_LABEL, type VendorPortalOnboardingState, type VendorStepStatus } from "@fa/shared";
import { Check, Send, X } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { ErrorNote } from "@/components/patterns/error-note";
import { LoadError } from "@/components/patterns/load-error";
import { StatusBadge, type Tone } from "@/components/patterns/status-badge";
import { VendorOnboardingBadge } from "@/components/patterns/vendor-onboarding-badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { errorMessage } from "@/lib/api/errors";
import { Skeleton } from "@/components/ui/skeleton";
import { useCurrentVendor } from "@/lib/vendor-session";
import { SubmitConfirmDialog } from "./submit-confirm-dialog";
import { usePortalAgreement, usePortalVerification, useSubmitForApproval, type PortalSubmissionCheck } from "./queries";

const STEP_TONE: Record<VendorStepStatus, Tone> = { PENDING: "neutral", VERIFIED: "success", FAILED: "danger" };

/**
 * What the vendor is told in each onboarding state (the tracker's state, T-1260, D-652); it carries no staff name or note
 * (D-296).
 */
export const stateText = (state: VendorPortalOnboardingState, agencyName: string): string => ({
  NOT_SUBMITTED: `Your registration is saved. Submit it for approval once your documents are uploaded, your identity and bank details are added and the agreement is accepted; ${agencyName} starts the review then.`,
  SUBMITTED: "Your details have been received and are waiting for review. You can put candidates forward once you are approved.",
  IN_VERIFICATION: `${agencyName} is checking your details. You can put candidates forward once you are approved.`,
  CORRECTION: `${agencyName} needs a corrected document. Send it under Documents we asked for. You can put candidates forward once you are approved.`,
  APPROVED: "You are approved. You can put candidates forward on the jobs shared with you.",
  REJECTED: `Your registration was not approved. Contact ${agencyName} to find out more.`,
})[state];

/** "Your verification" (T-846, D-296): the vendor's onboarding stage and each step's result. Read only; always shown, it is the vendor's one record of its status. */
export function MyVerification() {
  const { agencyName } = useCurrentVendor();
  const { data, error, isPending } = usePortalVerification();
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Your verification</CardTitle>
        <CardDescription>Where {agencyName} is with checking your identity, tax and bank details.</CardDescription>
      </CardHeader>
      <CardContent className="grid gap-3">
        {error ? (
          <LoadError error={error} compact />
        ) : isPending ? (
          <Skeleton className="h-20" />
        ) : (
          <>
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <VendorOnboardingBadge state={data.onboardingState} />
              <span className="text-muted-foreground">{VENDOR_TYPE_LABEL[data.vendorType]}</span>
            </div>
            <p className="text-sm">{stateText(data.onboardingState, agencyName)}</p>
            <ul className="grid gap-2 sm:grid-cols-3">
              {data.steps.map((step) => (
                <li key={step.step} className="flex items-center justify-between gap-2 rounded-md border px-3 py-2 text-sm">
                  <span>{VENDOR_VERIFICATION_STEP_LABEL[step.step]}</span>
                  <StatusBadge tone={STEP_TONE[step.status]}>{VENDOR_STEP_STATUS_LABEL[step.status]}</StatusBadge>
                </li>
              ))}
            </ul>
            {data.submission && <SubmitForApproval check={data.submission} />}
          </>
        )}
      </CardContent>
    </Card>
  );
}

function CheckItem({ ready, children }: { ready: boolean; children: React.ReactNode }) {
  return (
    <li className="flex items-center gap-2 text-sm">
      {ready ? <Check className="size-4 shrink-0 text-success" aria-hidden /> : <X className="size-4 shrink-0 text-destructive" aria-hidden />}
      <span>{children}</span>
      <span className="sr-only">{ready ? "(done)" : "(missing)"}</span>
    </li>
  );
}

/**
 * Submit for approval (T-2067, D-2290): shown while the vendor has not submitted. The button is on only when every
 * document of its type is uploaded and the agreement in force is accepted; the API checks both again. The button opens a
 * confirmation (T-2302, D-22302) that names what is sent and the agreement version accepted; only Confirm calls the API.
 */
function SubmitForApproval({ check }: { check: PortalSubmissionCheck }) {
  const { agencyName } = useCurrentVendor();
  const submit = useSubmitForApproval();
  const agreement = usePortalAgreement(true);
  const [open, setOpen] = useState(false);
  const version = agreement.data?.acceptedVersion;
  const documents = check.documents.map((d) => d.label).join(", ");
  const description = `You are submitting your registration for approval with these documents received: ${documents || "none required"}. ${version ? `Vendor agreement version ${version} accepted.` : "Vendor agreement accepted."} ${agencyName} starts its review after this.`;
  return (
    <div className="grid gap-3 rounded-md border p-3">
      <p className="text-sm font-medium">Before you submit</p>
      <ul className="grid gap-1.5">
        {check.documents.map((d) => (
          <CheckItem key={d.label} ready={d.ready}>
            {d.label}
          </CheckItem>
        ))}
        {check.identity.map((i) => (
          <CheckItem key={`identity-${i.label}`} ready={i.ready}>
            {i.label}
          </CheckItem>
        ))}
        <CheckItem ready={check.agreementAccepted}>Vendor agreement accepted</CheckItem>
      </ul>
      {!check.canSubmit && (
        <p className="text-xs text-muted-foreground">
          A missing document is one we have not received or asked you to correct. Send it under Documents we asked for. Add a missing number under Your details.
        </p>
      )}
      {submit.error && <ErrorNote>{errorMessage(submit.error)}</ErrorNote>}
      <div>
        <Button type="button" disabled={!check.canSubmit || submit.isPending} onClick={() => setOpen(true)}>
          <Send /> Submit for approval
        </Button>
        <SubmitConfirmDialog
          open={open}
          onOpenChange={setOpen}
          title="Submit for approval?"
          description={description}
          confirmLabel="Confirm and submit"
          pending={submit.isPending}
          onConfirm={() =>
            submit.mutate(undefined, {
              onSuccess: () => toast.success("Submitted for approval."),
              onSettled: () => setOpen(false),
            })
          }
        />
      </div>
    </div>
  );
}
