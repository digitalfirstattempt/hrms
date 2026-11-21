"use client";

import { canDecideRequirementCommercial, REQUIREMENT_COMMERCIAL_LABEL, REQUIREMENT_SALARY_BASIS_LABEL, requirementFeeBasisPhrase, sourcingBasisPhrase } from "@fa/shared";
import { Check, X } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { ErrorNote } from "@/components/patterns/error-note";
import { Field } from "@/components/patterns/field";
import { StatusBadge } from "@/components/patterns/status-badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { errorMessage } from "@/lib/api/errors";
import { basisPointsToPercentInput, formatPaise } from "@/lib/money";
import { useCurrentUser } from "@/lib/session";
import { slabText } from "./jd-fields";
import { useDecideCommercial, type Requirement } from "./queries";

/** Longest reason the API takes. */
const MAX_REASON = 500;

const TEXT = {
  PENDING: "Invoices use the client's terms until the Owner or the client's Manager approves these.",
  APPROVED: "Invoices use these terms in place of the client's.",
  REJECTED: "Invoices use the client's terms. Edit the terms to ask again.",
} as const;

const TONE = { PENDING: "warning", APPROVED: "success", REJECTED: "danger" } as const;

/**
 * The JD's own fee terms beyond the flat fee and percent (T-2151, Excel FLOW-013): fee basis, salary slabs and payment
 * terms, and the approval an override needs before invoices use it (D-2451). Fee roles only: the keys are absent for
 * the rest, so the section is not drawn. Approve and Reject follow the role and status; the API decides who may.
 */
export function RequirementFeeTerms({ requirement, archived }: { requirement: Requirement; archived: boolean }) {
  const me = useCurrentUser();
  const decide = useDecideCommercial(requirement.id);
  const [rejecting, setRejecting] = useState(false);
  const status = requirement.commercialStatus;
  if (status === undefined) return null;
  const canDecide = canDecideRequirementCommercial(me.role) && !archived && status === "PENDING";
  const slabs = requirement.feeSlabs ?? [];

  const run = (step: Parameters<typeof decide.mutate>[0], done: string) =>
    decide.mutate(step, {
      onSuccess: () => {
        toast.success(done);
        setRejecting(false);
      },
      onError: (e) => toast.error(errorMessage(e)),
    });

  return (
    <section aria-labelledby="fee-terms-heading" className="grid gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <h3 id="fee-terms-heading" className="text-sm font-semibold">
          Fee terms for this job
        </h3>
        <StatusBadge tone={TONE[status]}>{REQUIREMENT_COMMERCIAL_LABEL[status]}</StatusBadge>
      </div>
      <p className="text-sm text-muted-foreground">{TEXT[status]}</p>
      {status === "REJECTED" && requirement.commercialNote && <p className="text-sm break-words">Reason: {requirement.commercialNote}</p>}
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2 text-sm">
        <dt className="text-muted-foreground">Sourcing fee</dt>
        <dd className="tabular">{sourcingFeeText(requirement.client)}</dd>
        <dt className="text-muted-foreground">Fee basis</dt>
        <dd>{requirement.feeCtcBasis ? REQUIREMENT_SALARY_BASIS_LABEL[requirement.feeCtcBasis] : `Client's basis (${requirementFeeBasisPhrase(null, requirement.client.feeCtcBasis)})`}</dd>
        <dt className="text-muted-foreground">Payment terms</dt>
        <dd className="tabular">{requirement.paymentTermsDays == null ? "Client's credit days" : `${requirement.paymentTermsDays} days after the invoice`}</dd>
        <dt className="text-muted-foreground">Salary slabs</dt>
        <dd>
          {slabs.length === 0 ? (
            <span className="text-muted-foreground">—</span>
          ) : (
            <ul className="grid gap-1">
              {slabs.map((slab, i) => (
                <li key={i} className="tabular">
                  {slabText(slab)}
                </li>
              ))}
            </ul>
          )}
        </dd>
      </dl>
      {canDecide && (
        <div className="flex flex-wrap gap-2">
          <Button type="button" size="sm" disabled={decide.isPending} onClick={() => run({ action: "approve" }, "Fee terms approved.")}>
            <Check /> Approve fee terms
          </Button>
          <Button type="button" variant="outline" size="sm" disabled={decide.isPending} onClick={() => setRejecting(true)}>
            <X /> Reject
          </Button>
        </div>
      )}
      <Dialog open={rejecting} onOpenChange={setRejecting}>
        <DialogContent>
          {rejecting && (
            <RejectForm
              title={requirement.title}
              pending={decide.isPending}
              error={decide.isError ? errorMessage(decide.error) : null}
              onCancel={() => setRejecting(false)}
              onReject={(reason) => run({ action: "reject", reason }, "Fee terms rejected.")}
            />
          )}
        </DialogContent>
      </Dialog>
    </section>
  );
}

/** The client's one-time sourcing fee: flat, or a percent against what it is a share of (T-2321, FLOW-006). */
function sourcingFeeText(client: Requirement["client"]): string {
  if (client.sourcingFeePaise != null) return formatPaise(client.sourcingFeePaise);
  if (client.sourcingFeeBasisPoints == null) return "—";
  const phrase = sourcingBasisPhrase(client.sourcingFeeCtcBasis, client.feeCtcBasis);
  return `${basisPointsToPercentInput(client.sourcingFeeBasisPoints)}% of ${phrase}${client.sourcingFeeCtcBasis == null ? " (the fee basis)" : ""}`;
}

function RejectForm({ title, pending, error, onCancel, onReject }: { title: string; pending: boolean; error: string | null; onCancel: () => void; onReject: (reason: string) => void }) {
  const [reasonError, setReasonError] = useState<string | null>(null);
  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const reason = String(new FormData(event.currentTarget).get("reason") ?? "").trim();
    if (!reason) {
      setReasonError("Give a reason for rejecting.");
      return;
    }
    setReasonError(null);
    onReject(reason);
  };
  return (
    <form onSubmit={onSubmit} className="grid gap-4">
      <DialogHeader>
        <DialogTitle>Reject the fee terms of {title}</DialogTitle>
        <DialogDescription>Invoices keep using the client&apos;s terms. The person who set them sees the reason.</DialogDescription>
      </DialogHeader>
      <Field id="fee-terms-reject-reason" label="Reason" required error={reasonError ?? undefined}>
        <Textarea id="fee-terms-reject-reason" name="reason" maxLength={MAX_REASON} rows={3} />
      </Field>
      {error && <ErrorNote>{error}</ErrorNote>}
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onCancel}>
          Close
        </Button>
        <Button type="submit" disabled={pending}>
          {pending ? "Rejecting…" : "Reject"}
        </Button>
      </DialogFooter>
    </form>
  );
}
