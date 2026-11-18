"use client";

import { MAX_VENDOR_AGREEMENT_BODY, ROLE_LABEL, canManageAgencyRegistrations, findNavItem } from "@fa/shared";
import { Download, Lock, ScrollText } from "lucide-react";
import { useRef, useState } from "react";
import { toast } from "sonner";
import { EmptyState } from "@/components/patterns/empty-state";
import { Field } from "@/components/patterns/field";
import { Form, FormErrorNote } from "@/components/patterns/form";
import { LoadError } from "@/components/patterns/load-error";
import { PageHeader } from "@/components/patterns/page-header";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { Input } from "@/components/ui/input";
import { errorMessage } from "@/lib/api/errors";
import { formatDateTime } from "@/lib/datetime";
import { formatFileSize } from "@/lib/file-size";
import { saveBlob } from "@/lib/save-blob";
import { useCurrentUser } from "@/lib/session";
import { AGREEMENT_ACCEPT, agreementProblem } from "../../vendors/_components/format";
import { useCurrentVendorAgreement, useDownloadVendorAgreementPdf, usePublishVendorAgreement, type VendorAgreementTerms } from "./queries";

/**
 * Vendor agreement (T-1702, D-2201, Excel Vendor Agreement step 9) for a platform admin: the version in force and a form
 * to publish the next one. The agreement is one text for every agency; a new version asks every vendor to accept again
 * (D-1742). The page only hides things; the API refuses anyone but a platform admin.
 */
export function VendorAgreementView() {
  const me = useCurrentUser();
  const item = findNavItem("platform-vendor-agreement", me.role);
  if (!item) return null;
  if (!canManageAgencyRegistrations(me)) {
    return <EmptyState icon={Lock} title="No access" hint={`${ROLE_LABEL[me.role]} can't open ${item.title}. Only a platform admin can.`} />;
  }
  return (
    <>
      <PageHeader title={item.title} description={item.purpose} />
      <Agreement />
    </>
  );
}

function Agreement() {
  const { data, error, refetch } = useCurrentVendorAgreement();
  if (error) return <LoadError error={error} onRetry={refetch} />;
  if (!data) return <Skeleton className="h-96" />;
  // Keyed by version: after a publish the form starts again from the new text.
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-6">
      <InForce agreement={data} />
      <Publish key={data.version} current={data} />
    </div>
  );
}

function InForce({ agreement }: { agreement: VendorAgreementTerms }) {
  const download = useDownloadVendorAgreementPdf();
  const { pdf } = agreement;
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <ScrollText className="size-4" aria-hidden /> In force: version {agreement.version}
        </CardTitle>
        <CardDescription>{agreement.publishedAt ? `Published ${formatDateTime(agreement.publishedAt)}.` : "The first version, built into the app. Nothing has been published yet."}</CardDescription>
      </CardHeader>
      <CardContent className="grid gap-3">
        <div tabIndex={0} role="region" aria-label="Agreement in force" className="max-h-80 overflow-y-auto rounded-md border bg-muted/30 p-4 text-sm whitespace-pre-wrap">
          {agreement.body}
        </div>
        {pdf ? (
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={download.isPending}
              onClick={() => download.mutate(undefined, { onSuccess: (blob) => saveBlob(blob, pdf.fileName), onError: (e) => toast.error(errorMessage(e)) })}
            >
              <Download /> Download PDF
            </Button>
            <span className="min-w-0 truncate text-muted-foreground">
              {pdf.fileName} · {formatFileSize(pdf.sizeBytes)}
            </span>
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">No PDF with this version.</p>
        )}
      </CardContent>
    </Card>
  );
}

function Publish({ current }: { current: VendorAgreementTerms }) {
  const publish = usePublishVendorAgreement();
  const [body, setBody] = useState(current.body);
  const [problem, setProblem] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [pdf, setPdf] = useState<File | null>(null);
  const [pdfProblem, setPdfProblem] = useState<string | null>(null);
  const pdfInput = useRef<HTMLInputElement>(null);
  const next = current.version + 1;
  const unchanged = body.trim() === current.body.trim();

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!body.trim()) return setProblem("Enter the agreement text.");
    if (unchanged) return setProblem("Change the text first: it is the same as the version in force.");
    setConfirming(true);
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Publish version {next}</CardTitle>
        <CardDescription>
          The new text applies to every agency at once. Each vendor must accept it before putting candidates forward; what vendors accepted before stays on record.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <Form error={publish.error} onSubmit={onSubmit} aria-label="Publish a vendor agreement version" className="grid gap-4">
          <Field id="body" label="Agreement text" required error={problem} hint={`${body.length.toLocaleString("en-IN")} of ${MAX_VENDOR_AGREEMENT_BODY.toLocaleString("en-IN")} characters.`}>
            <Textarea
              id="body"
              value={body}
              maxLength={MAX_VENDOR_AGREEMENT_BODY}
              rows={14}
              onChange={(e) => {
                setBody(e.target.value);
                setProblem(null);
              }}
              className="font-mono text-xs"
            />
          </Field>
          <Field id="file" label="Agreement PDF" error={pdfProblem} hint="Optional. A PDF of this version, up to 2 MB. Vendors can open it before they accept; it cannot be changed after publishing.">
            <Input
              ref={pdfInput}
              id="file"
              type="file"
              accept={AGREEMENT_ACCEPT}
              className="text-sm"
              onChange={(e) => {
                const file = e.target.files?.[0] ?? null;
                const refused = file ? agreementProblem(file) : null;
                setPdfProblem(refused);
                setPdf(refused ? null : file);
              }}
            />
          </Field>
          <FormErrorNote />
          <div className="flex flex-wrap gap-2">
            <Button type="submit" disabled={publish.isPending || pdfProblem !== null}>
              Publish version {next}
            </Button>
            <Button type="button" variant="outline" disabled={unchanged || publish.isPending} onClick={() => setBody(current.body)}>
              Start again
            </Button>
          </div>
        </Form>
      </CardContent>
      <Dialog open={confirming} onOpenChange={setConfirming}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Publish version {next}?</DialogTitle>
            <DialogDescription>
              Every vendor of every agency is asked to accept it, and cannot put candidates forward until they do. A published version cannot be changed.
              {pdf ? ` It carries ${pdf.name}.` : " It carries no PDF."}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setConfirming(false)}>
              Cancel
            </Button>
            <Button
              type="button"
              disabled={publish.isPending}
              onClick={() =>
                publish.mutate(
                  { body, pdf },
                  {
                    onSuccess: (made) => {
                      setConfirming(false);
                      toast.success(`Version ${made.version} published.`);
                    },
                    onError: () => setConfirming(false),
                  },
                )
              }
            >
              {publish.isPending ? "Publishing…" : `Publish version ${next}`}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Card>
  );
}
