"use client";

import { VENDOR_STEP_STATUS_LABEL, VENDOR_TYPE_LABEL, VENDOR_VERIFICATION_STEP_LABEL, type VendorStepStatus, type VendorVerificationStatus } from "@fa/shared";
import { LoadError } from "@/components/patterns/load-error";
import { StatusBadge, type Tone } from "@/components/patterns/status-badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { usePortalVerification } from "./queries";

const STEP_TONE: Record<VendorStepStatus, Tone> = { PENDING: "neutral", VERIFIED: "success", FAILED: "danger" };

/** What the vendor is told about each stage; it carries no staff name or note (D-296). */
const STATUS_TEXT: Record<VendorVerificationStatus, { label: string; tone: Tone; text: string }> = {
  PENDING_REVIEW: { label: "Pending review", tone: "warning", text: "Your details have been received and are waiting for review. You can put candidates forward once you are approved." },
  IN_VERIFICATION: { label: "In verification", tone: "info", text: "First Attempt is checking your details. You can put candidates forward once you are approved." },
  APPROVED: { label: "Approved", tone: "success", text: "You are approved. You can put candidates forward on the jobs shared with you." },
  REJECTED: { label: "Rejected", tone: "danger", text: "Your registration was not approved. Contact First Attempt to find out more." },
};

/** "Your verification" (T-846, D-296): the vendor's onboarding stage and each step's result. Read only; always shown, it is the vendor's one record of its status. */
export function MyVerification() {
  const { data, error, isPending } = usePortalVerification();
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Your verification</CardTitle>
        <CardDescription>Where First Attempt is with checking your identity, tax and bank details.</CardDescription>
      </CardHeader>
      <CardContent className="grid gap-3">
        {error ? (
          <LoadError error={error} compact />
        ) : isPending ? (
          <Skeleton className="h-20" />
        ) : (
          <>
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <StatusBadge tone={STATUS_TEXT[data.status].tone}>{STATUS_TEXT[data.status].label}</StatusBadge>
              <span className="text-muted-foreground">{VENDOR_TYPE_LABEL[data.vendorType]}</span>
            </div>
            <p className="text-sm">{STATUS_TEXT[data.status].text}</p>
            <ul className="grid gap-2 sm:grid-cols-3">
              {data.steps.map((step) => (
                <li key={step.step} className="flex items-center justify-between gap-2 rounded-md border px-3 py-2 text-sm">
                  <span>{VENDOR_VERIFICATION_STEP_LABEL[step.step]}</span>
                  <StatusBadge tone={STEP_TONE[step.status]}>{VENDOR_STEP_STATUS_LABEL[step.status]}</StatusBadge>
                </li>
              ))}
            </ul>
          </>
        )}
      </CardContent>
    </Card>
  );
}
