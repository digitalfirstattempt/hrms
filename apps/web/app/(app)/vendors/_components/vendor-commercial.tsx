"use client";

import { MAX_VENDOR_AGREEMENT_NOTE } from "@fa/shared";
import { Plus } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Field, invalidProps } from "@/components/patterns/field";
import { Form, FormErrorNote } from "@/components/patterns/form";
import { LoadError } from "@/components/patterns/load-error";
import { Pager } from "@/components/patterns/pager";
import { StatusBadge, type Tone } from "@/components/patterns/status-badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { formatBusinessDate, formatDateTime } from "@/lib/datetime";
import { describePayoutTerms } from "@/lib/vendor-payouts";
import { AgreementVersionDialog } from "./agreement-version-dialog";
import { useVendorAgreementVersions, useVoidVendorAgreement, type Vendor, type VendorAgreementVersion } from "./queries";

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
        A placement is paid on the version in force on its joining day. Where no version covers it: {standard ?? "no payout is raised"}.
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
                {v.note && <p className="text-xs text-muted-foreground">{v.note}</p>}
                <p className="text-xs text-muted-foreground">
                  Added by {v.createdBy.name} · {formatDateTime(v.createdAt)}
                </p>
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
