"use client";

import { MAX_VENDOR_AGREEMENT_NOTE } from "@fa/shared";
import { Download, FileText, Plus, Upload } from "lucide-react";
import { useRef, useState } from "react";
import { toast } from "sonner";
import { ErrorNote } from "@/components/patterns/error-note";
import { Field, invalidProps } from "@/components/patterns/field";
import { Form, FormErrorNote } from "@/components/patterns/form";
import { LoadError } from "@/components/patterns/load-error";
import { Pager } from "@/components/patterns/pager";
import { StatusBadge, type Tone } from "@/components/patterns/status-badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { errorMessage } from "@/lib/api/errors";
import { formatBusinessDate, formatDateTime } from "@/lib/datetime";
import { formatFileSize } from "@/lib/file-size";
import { saveBlob } from "@/lib/save-blob";
import { describePayoutTerms } from "@/lib/vendor-payouts";
import { AgreementVersionDialog } from "./agreement-version-dialog";
import { AGREEMENT_ACCEPT, agreementProblem } from "./format";
import { useDownloadVersionPdf, useUploadVersionPdf, useVendorAgreementVersions, useVoidVendorAgreement, type Vendor, type VendorAgreementVersion } from "./queries";

const STATE_LABEL: Record<VendorAgreementVersion["state"], string> = { IN_FORCE: "In force", UPCOMING: "Upcoming", SUPERSEDED: "Replaced", VOIDED: "Voided" };
const STATE_TONE: Record<VendorAgreementVersion["state"], Tone> = { IN_FORCE: "success", UPCOMING: "info", SUPERSEDED: "neutral", VOIDED: "danger" };

/**
 * The vendor's commercial agreement (T-847, F-114, D-330), in the vendor's detail sheet: the versions of its commission
 * and payout terms by start day. Everyone who opens the sheet reads them (Owner, Manager, Accounts); Owner and Managers
 * (`canWrite`) add a version or void one that has not started. The version in force and each state are the API's.
 */
export function VendorCommercial({ vendor, canWrite }: { vendor: Vendor; canWrite: boolean }) {
  const [page, setPage] = useState(1);
  const [adding, setAdding] = useState(false);
  const [voiding, setVoiding] = useState<VendorAgreementVersion | null>(null);
  const versions = useVendorAgreementVersions(vendor.id, page);
  const standard = describePayoutTerms({ kind: vendor.payoutKind, basisPoints: vendor.payoutBasisPoints, flatPaise: vendor.payoutFlatPaise, days: vendor.payoutDays });

  return (
    <section aria-labelledby="vendor-commercial-heading" className="grid gap-3">
      <div className="flex items-center justify-between gap-2">
        <h3 id="vendor-commercial-heading" className="text-sm font-semibold">
          Commercial agreement
        </h3>
        {canWrite && (
          <Button type="button" variant="outline" size="sm" onClick={() => setAdding(true)}>
            <Plus /> Add version
          </Button>
        )}
      </div>
      <p className="text-sm text-muted-foreground">
        A placement is paid on the version in force on its joining day. Where no version covers it: {standard ?? "a payout is raised only on a job with its own vendor payout"}.
      </p>
      {versions.isPending ? (
        <Skeleton className="h-16 w-full" />
      ) : versions.isError ? (
        <LoadError error={versions.error} onRetry={() => versions.refetch()} />
      ) : versions.data.total === 0 ? (
        <p className="text-sm text-muted-foreground">No agreement versions yet.</p>
      ) : (
        <>
          <ul className="grid gap-2">
            {versions.data.items.map((v) => (
              <li key={v.id} className="grid gap-1 rounded-lg border px-3 py-2 text-sm">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="flex items-center gap-2 font-medium">
                    Version {v.version}
                    <StatusBadge tone={STATE_TONE[v.state]}>{STATE_LABEL[v.state]}</StatusBadge>
                  </span>
                  {canWrite && v.canVoid && (
                    <Button type="button" variant="outline" size="sm" onClick={() => setVoiding(v)}>
                      Void
                    </Button>
                  )}
                </div>
                <p>{describePayoutTerms({ kind: v.payoutKind, basisPoints: v.payoutBasisPoints, flatPaise: v.payoutFlatPaise, days: v.payoutDays })}</p>
                <p className="text-xs text-muted-foreground">
                  From {formatBusinessDate(v.effectiveFrom)} · {v.replacementDays === null ? "no replacement period" : `replacement period ${v.replacementDays} ${v.replacementDays === 1 ? "day" : "days"}`}
                </p>
                <p className="text-xs text-muted-foreground">
                  {v.requireClientPaid ? "Payable after the client invoice is paid" : "Payable before the client pays"} · {v.minSeatDays === null ? "no minimum days in seat" : `minimum ${v.minSeatDays} ${v.minSeatDays === 1 ? "day" : "days"} in seat`}
                </p>
                {v.note && <p className="text-xs text-muted-foreground">{v.note}</p>}
                <p className="text-xs text-muted-foreground">
                  Added by {v.createdBy.name} · {formatDateTime(v.createdAt)}
                </p>
                <VersionPdf vendor={vendor} version={v} canWrite={canWrite && !v.voidedAt} />
                {v.voidedAt && v.voidedBy && (
                  <p className="text-xs text-danger">
                    Voided by {v.voidedBy.name} · {formatDateTime(v.voidedAt)}: {v.voidReason}
                  </p>
                )}
              </li>
            ))}
          </ul>
          {versions.data.total > versions.data.pageSize && <Pager page={page} pageSize={versions.data.pageSize} total={versions.data.total} onPage={setPage} />}
        </>
      )}
      <AgreementVersionDialog vendor={vendor} open={adding} onOpenChange={setAdding} />
      <Dialog open={voiding !== null} onOpenChange={(open) => !open && setVoiding(null)}>
        <DialogContent>{voiding && <VoidForm key={voiding.id} vendor={vendor} version={voiding} onDone={() => setVoiding(null)} />}</DialogContent>
      </Dialog>
    </section>
  );
}

function VoidForm({ vendor, version, onDone }: { vendor: Vendor; version: VendorAgreementVersion; onDone: () => void }) {
  const voidVersion = useVoidVendorAgreement(vendor.id);
  const [reason, setReason] = useState("");
  const [reasonError, setReasonError] = useState<string | null>(null);

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!reason.trim()) {
      setReasonError("Give a reason.");
      return;
    }
    setReasonError(null);
    voidVersion.mutate(
      { agreementId: version.id, reason: reason.trim() },
      {
        onSuccess: () => {
          toast.success(`Version ${version.version} voided.`);
          onDone();
        },
      },
    );
  };

  return (
    <Form error={voidVersion.error} className="grid gap-4" onSubmit={onSubmit}>
      <DialogHeader>
        <DialogTitle>Void version {version.version}?</DialogTitle>
        <DialogDescription>It has not started, so no payout was raised under it. The terms before it stay in force. This cannot be undone: add a new version instead.</DialogDescription>
      </DialogHeader>
      <Field id="agreement-void-reason" name="reason" label="Reason" required error={reasonError}>
        <Textarea
          id="agreement-void-reason"
          value={reason}
          onChange={(event) => setReason(event.target.value)}
          maxLength={MAX_VENDOR_AGREEMENT_NOTE}
          placeholder="Why the version is withdrawn"
          {...invalidProps("agreement-void-reason", reasonError)}
        />
      </Field>
      <FormErrorNote />
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" variant="destructive" disabled={voidVersion.isPending}>
          {voidVersion.isPending ? "Saving…" : "Void version"}
        </Button>
      </DialogFooter>
    </Form>
  );
}

/** The signed PDF of one version (T-1006, D-961): download for everyone who reads the versions, attach or replace for writers. */
function VersionPdf({ vendor, version, canWrite }: { vendor: Vendor; version: VendorAgreementVersion; canWrite: boolean }) {
  const input = useRef<HTMLInputElement>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const upload = useUploadVersionPdf(vendor.id);
  const download = useDownloadVersionPdf(vendor.id);
  const { pdf } = version;

  const onChoose = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    const refused = agreementProblem(file);
    setProblem(refused);
    if (refused) return;
    upload.mutate(
      { agreementId: version.id, file },
      {
        onSuccess: () => toast.success(`Signed PDF saved on version ${version.version}.`),
        onError: (e) => setProblem(errorMessage(e)),
      },
    );
  };

  if (!pdf && !canWrite) return null;
  return (
    <div className="grid gap-1">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        {pdf ? (
          <span className="flex min-w-0 items-center gap-1.5 text-muted-foreground">
            <FileText className="size-3.5 shrink-0" aria-hidden />
            <span className="truncate">{pdf.fileName}</span>
            <span className="shrink-0">· {formatFileSize(pdf.sizeBytes)}</span>
          </span>
        ) : (
          <span className="text-muted-foreground">No signed PDF yet.</span>
        )}
        <span className="flex gap-2">
          {pdf && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={download.isPending}
              onClick={() => download.mutate(version.id, { onSuccess: (blob) => saveBlob(blob, pdf.fileName), onError: (e) => toast.error(errorMessage(e)) })}
              aria-label={`Download signed PDF of version ${version.version}`}
            >
              <Download /> Download
            </Button>
          )}
          {canWrite && (
            <>
              <input ref={input} type="file" accept={AGREEMENT_ACCEPT} className="sr-only" tabIndex={-1} aria-label={`Signed PDF for version ${version.version}`} onChange={onChoose} />
              <Button type="button" variant="outline" size="sm" disabled={upload.isPending} onClick={() => input.current?.click()}>
                <Upload /> {upload.isPending ? "Uploading…" : pdf ? "Replace PDF" : "Attach PDF"}
              </Button>
            </>
          )}
        </span>
      </div>
      {problem && <ErrorNote variant="plain" size="xs">{problem}</ErrorNote>}
    </div>
  );
}
