"use client";

import { Download, FileText, ScrollText } from "lucide-react";
import { toast } from "sonner";
import { LoadError } from "@/components/patterns/load-error";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { errorMessage } from "@/lib/api/errors";
import { formatFileSize } from "@/lib/file-size";
import { saveBlob } from "@/lib/save-blob";
import { useCurrentVendor } from "@/lib/vendor-session";
import { downloadAgreement, effectiveDay } from "./agreement-gate";
import { useDownloadAgreementPdf, usePortalAgreement } from "./queries";

/**
 * The agreement on Profile (T-2372, D-22372): the version in force the vendor accepted, with the same downloads the
 * acceptance screen offers. Read only; accepting stays with `AgreementGate`, which shows before every page while one is due.
 * Main login only (the page guards it; a seat gets 403).
 */
export function MyAgreement() {
  const { agencyName } = useCurrentVendor();
  const { data, error, isPending } = usePortalAgreement(true);
  const downloadPdf = useDownloadAgreementPdf();
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <ScrollText className="size-4" aria-hidden /> Vendor agreement
        </CardTitle>
        <CardDescription>The agreement your agency accepted with {agencyName}.</CardDescription>
      </CardHeader>
      <CardContent className="grid gap-3">
        {error ? (
          <LoadError error={error} compact />
        ) : isPending ? (
          <Skeleton className="h-12" />
        ) : (
          <>
            <p className="text-sm">
              {data.acceptedVersion !== null ? `You accepted version ${data.acceptedVersion}.` : "Not accepted yet."}{" "}
              {data.effectiveFrom ? `Version ${data.currentVersion} is in force since ${effectiveDay(data.effectiveFrom)}.` : `Version ${data.currentVersion} is in force.`}
            </p>
            <div className="flex flex-wrap gap-2">
              {data.pdf && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={downloadPdf.isPending}
                  onClick={() => {
                    const pdf = data.pdf;
                    if (!pdf) return;
                    downloadPdf.mutate(undefined, { onSuccess: (blob) => saveBlob(blob, pdf.fileName), onError: (e) => toast.error(errorMessage(e)) });
                  }}
                >
                  <FileText className="size-4" aria-hidden /> Download the agreement PDF ({formatFileSize(data.pdf.sizeBytes)})
                </Button>
              )}
              <Button type="button" variant="outline" size="sm" onClick={() => downloadAgreement(data)}>
                <Download className="size-4" aria-hidden /> Download this agreement
              </Button>
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}
