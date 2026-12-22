"use client";

import { useState } from "react";
import { Download, FileText, ScrollText } from "lucide-react";
import { toast } from "sonner";
import { LoadError } from "@/components/patterns/load-error";
import { PageHeader } from "@/components/patterns/page-header";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { errorMessage } from "@/lib/api/errors";
import { formatFileSize } from "@/lib/file-size";
import { saveBlob } from "@/lib/save-blob";
import { useCurrentVendor } from "@/lib/vendor-session";
import { useAcceptAgreement, useDownloadAgreementPdf, usePortalAgreement, type PortalAgreement } from "./queries";

/**
 * Opens the portal only once the main login accepted the agreement in force (T-1740, Vendor Agreement step 4 and 9).
 * Until then the agreement is the only thing on the page. A recruiter seat cannot read or accept it (main login only, API
 * 403), so the gate leaves a seat alone; the API still refuses its submissions until the main login accepts. A UX
 * screen, not security: the API gate (D-1710) blocks adding and putting forward candidates either way.
 */
export function AgreementGate({ children }: { children: React.ReactNode }) {
  const vendor = useCurrentVendor();
  const { data, error, isPending } = usePortalAgreement(vendor.isMain);
  if (!vendor.isMain) return children;
  if (error) return <LoadError error={error} />;
  if (isPending) return <Skeleton className="h-96" aria-busy="true" />;
  if (data.required) return <AcceptAgreement agreement={data} />;
  return children;
}

function AcceptAgreement({ agreement }: { agreement: PortalAgreement }) {
  const { agencyName } = useCurrentVendor();
  const accept = useAcceptAgreement();
  // The version's PDF (T-2066, D-2202), opened before accepting when the version carries one.
  const downloadPdf = useDownloadAgreementPdf();
  const { pdf } = agreement;
  // Unchecked by default, never remembered: the vendor ticks it for this version.
  const [agreed, setAgreed] = useState(false);
  const again = agreement.state === "REACCEPTANCE_PENDING";
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-6">
      <PageHeader
        title={again ? "Accept the updated vendor agreement" : "Accept the vendor agreement"}
        description={
          again
            ? `${agencyName} published a new version of the vendor agreement. Read it and accept it to keep putting candidates forward.`
            : "Read the vendor agreement and accept it before you submit candidates or open any other page."
        }
      />
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <ScrollText className="size-4" aria-hidden /> Vendor agreement, version {agreement.currentVersion}
          </CardTitle>
          <CardDescription>
            {agreement.effectiveFrom ? `In force since ${effectiveDay(agreement.effectiveFrom)}. ` : "The first version, in force from the start. "}
            Your acceptance is recorded with your name, email and the time, together with this exact text.
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4">
          <div tabIndex={0} role="region" aria-label="Vendor agreement text" className="max-h-96 overflow-y-auto rounded-md border bg-muted/30 p-4 text-sm whitespace-pre-wrap">
            {agreement.body}
          </div>
          <div className="flex flex-wrap gap-2">
            {pdf && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={downloadPdf.isPending}
                onClick={() => downloadPdf.mutate(undefined, { onSuccess: (blob) => saveBlob(blob, pdf.fileName), onError: (e) => toast.error(errorMessage(e)) })}
              >
                <FileText className="size-4" aria-hidden /> Download the agreement PDF ({formatFileSize(pdf.sizeBytes)})
              </Button>
            )}
            <Button type="button" variant="outline" size="sm" onClick={() => downloadAgreement(agreement)}>
              <Download className="size-4" aria-hidden /> Download this agreement
            </Button>
          </div>
          <label className="flex items-start gap-2 text-sm">
            <input type="checkbox" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} className="mt-0.5 size-4 accent-primary" />
            <span>I have read the vendor agreement and accept it on behalf of my agency.</span>
          </label>
          {accept.error && (
            <p role="alert" className="text-sm text-danger">
              {errorMessage(accept.error)}
            </p>
          )}
          <div>
            <Button disabled={!agreed || accept.isPending} onClick={() => accept.mutate(agreement.currentVersion, { onSuccess: () => toast.success("Agreement accepted.") })}>
              Accept and continue
            </Button>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}

/** The day the version was published, as India reads it. */
export function effectiveDay(iso: string): string {
  return new Date(iso).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Kolkata" });
}

/** Saves the exact text on screen as a file, so the vendor keeps what they read. */
export function downloadAgreement(agreement: PortalAgreement) {
  const url = URL.createObjectURL(new Blob([agreement.body], { type: "text/plain;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = `vendor-agreement-v${agreement.currentVersion}.txt`;
  link.click();
  URL.revokeObjectURL(url);
}
