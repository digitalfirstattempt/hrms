"use client";

import {
  MAX_VENDOR_VERIFICATION_NOTE,
  VENDOR_IDENTITY_FIELD_LABEL,
  VENDOR_REGISTRATION_SOURCE_LABEL,
  VENDOR_STEP_STATUS_LABEL,
  VENDOR_TYPE_LABEL,
  VENDOR_VERIFICATION_EVENT_LABEL,
  VENDOR_VERIFICATION_STEP_LABEL,
  VENDOR_VERIFICATION_STATUS_LABEL,
  type VendorStepStatus,
  type VendorVerificationStep,
} from "@fa/shared";
import { Check, RotateCcw, X } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { ChangeLog } from "@/components/patterns/change-log";
import { Field, invalidProps } from "@/components/patterns/field";
import { Form, FormErrorNote } from "@/components/patterns/form";
import { LoadError } from "@/components/patterns/load-error";
import { Pager } from "@/components/patterns/pager";
import { StatusBadge, type Tone } from "@/components/patterns/status-badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { useCan } from "@/lib/permissions";
import { formatDateTime } from "@/lib/datetime";
import {
  useApproveVendor,
  useDecideVendorStep,
  useRejectVendor,
  useReopenVendor,
  useVendorVerification,
  useVendorVerificationEvents,
  type Vendor,
} from "./queries";
import { VendorVerificationBadge } from "./vendor-verification-badge";

const STEP_TONE: Record<VendorStepStatus, Tone> = { PENDING: "neutral", VERIFIED: "success", FAILED: "danger" };

type Action = { kind: "fail"; step: VendorVerificationStep } | { kind: "approve" } | { kind: "reject" } | { kind: "reopen" };

/**
 * The onboarding review of a vendor (T-846, F-113, D-295), in its detail sheet: stage, the three steps with their
 * results, approve, reject and reopen for the Owner and Managers (`canWrite`), and the review log. The API decides
 * what is allowed (a step needs its details on file, approval needs every step verified); the buttons only follow
 * the status it sends.
 */
export function VendorVerification({ vendor, canWrite }: { vendor: Vendor; canWrite: boolean }) {
  const { data, error, isPending, refetch } = useVendorVerification(vendor.id);
  const decide = useDecideVendorStep(vendor.id);
  const [action, setAction] = useState<Action | null>(null);
  const [page, setPage] = useState(1);
  const events = useVendorVerificationEvents(vendor.id, page);
  const canApprove = useCan("vendors", "approve") && canWrite;
  const inReview = data?.status === "PENDING_REVIEW" || data?.status === "IN_VERIFICATION";

  const verify = (step: VendorVerificationStep) =>
    decide.mutate(
      { step, result: "VERIFIED" },
      {
        onSuccess: () => toast.success(`${VENDOR_VERIFICATION_STEP_LABEL[step]} verified.`),
        onError: (e) => toast.error(e.message),
      },
    );

  return (
    <section aria-labelledby="vendor-verification-heading" className="grid gap-3">
      <h3 id="vendor-verification-heading" className="text-sm font-semibold">
        Onboarding review
      </h3>
      {error ? (
        <LoadError error={error} compact onRetry={() => void refetch()} />
      ) : isPending ? (
        <Skeleton className="h-24" />
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <VendorVerificationBadge status={data.status} />
            <span className="text-muted-foreground">
              {VENDOR_TYPE_LABEL[data.vendorType]} · {VENDOR_REGISTRATION_SOURCE_LABEL[data.registrationSource]}
            </span>
          </div>
          {data.status === "APPROVED" && <p className="text-xs text-muted-foreground">Approved vendors can be given jobs and put candidates forward.</p>}
          {(data.status === "PENDING_REVIEW" || data.status === "IN_VERIFICATION") && (
            <p className="text-xs text-muted-foreground">Not approved yet: this vendor cannot be given jobs or put candidates forward.</p>
          )}
          {data.status === "REJECTED" && <p className="text-xs text-muted-foreground">Rejected. Reopen the review to check the details again.</p>}
          {data.status === "NOT_SUBMITTED" && (
            <p className="text-xs text-muted-foreground">The vendor registered itself and has not submitted for approval yet. You can review it once it submits from its portal.</p>
          )}
          <ul className="grid gap-2">
            {data.steps.map((step) => (
              <li key={step.step} className="grid gap-1 rounded-md border px-3 py-2 text-sm">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-medium">{VENDOR_VERIFICATION_STEP_LABEL[step.step]}</span>
                  <StatusBadge tone={STEP_TONE[step.status]}>{VENDOR_STEP_STATUS_LABEL[step.status]}</StatusBadge>
                </div>
                {step.missing.length > 0 && step.status !== "VERIFIED" && (
                  <p className="text-xs text-muted-foreground">Still to add: {step.missing.map((f) => VENDOR_IDENTITY_FIELD_LABEL[f]).join(", ")}.</p>
                )}
                {step.note && <p className="text-xs">{step.note}</p>}
                {step.decidedBy && step.decidedAt && (
                  <p className="text-xs text-muted-foreground">
                    {step.decidedBy.name} · {formatDateTime(step.decidedAt)}
                  </p>
                )}
                {canWrite && inReview && (
                  <div className="flex gap-2 pt-1">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={decide.isPending || step.status === "VERIFIED" || step.missing.length > 0}
                      aria-label={`Verify ${VENDOR_VERIFICATION_STEP_LABEL[step.step]}`}
                      onClick={() => verify(step.step)}
                    >
                      <Check /> Verify
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={decide.isPending || step.status === "FAILED"}
                      aria-label={`Fail ${VENDOR_VERIFICATION_STEP_LABEL[step.step]}`}
                      onClick={() => setAction({ kind: "fail", step: step.step })}
                    >
                      <X /> Fail
                    </Button>
                  </div>
                )}
              </li>
            ))}
          </ul>
          {canApprove && data.approvalBlocker && <p className="text-sm text-muted-foreground">{data.approvalBlocker}</p>}
          {canWrite && (
            <div className="flex flex-wrap gap-2">
              {canApprove && inReview && (
                <>
                  <Button type="button" size="sm" disabled={!data.canApprove} onClick={() => setAction({ kind: "approve" })}>
                    <Check /> Approve vendor
                  </Button>
                  <Button type="button" variant="destructive" size="sm" onClick={() => setAction({ kind: "reject" })}>
                    <X /> Reject
                  </Button>
                </>
              )}
              {(data.status === "APPROVED" || data.status === "REJECTED") && (
                <Button type="button" variant="outline" size="sm" onClick={() => setAction({ kind: "reopen" })}>
                  <RotateCcw /> Reopen review
                </Button>
              )}
            </div>
          )}
        </>
      )}
      {events.data && events.data.total > 0 && (
        <div className="grid gap-2">
          <ChangeLog data={{ items: events.data.items.map((e) => ({ ...e, note: e.reason, changedBy: e.actor ?? { name: "The vendor" } })) }} isPending={events.isPending} error={events.error}>
            {(e) => (
              <span className="font-medium">
                {VENDOR_VERIFICATION_EVENT_LABEL[e.kind]}
                {e.step ? `: ${VENDOR_VERIFICATION_STEP_LABEL[e.step]}` : ""}
                {e.kind !== "STEP_VERIFIED" && e.kind !== "STEP_FAILED" && e.toStatus && e.fromStatus ? ` (${VENDOR_VERIFICATION_STATUS_LABEL[e.fromStatus]} to ${VENDOR_VERIFICATION_STATUS_LABEL[e.toStatus]})` : ""}
              </span>
            )}
          </ChangeLog>
          {events.data.total > events.data.pageSize && <Pager page={events.data.page} pageSize={events.data.pageSize} total={events.data.total} onPage={setPage} />}
        </div>
      )}
      <Dialog open={action !== null} onOpenChange={(open) => !open && setAction(null)}>
        <DialogContent>{action && <ActionForm key={action.kind} vendor={vendor} action={action} onDone={() => setAction(null)} />}</DialogContent>
      </Dialog>
    </section>
  );
}

const COPY = {
  fail: { title: "Fail this step?", description: "Say what is wrong, without writing out an Aadhaar, PAN or account number. The vendor stays in review and cannot be approved until the step is verified.", submit: "Fail step", label: "Note", required: true },
  approve: { title: "Approve this vendor?", description: "An approved vendor can be given jobs and put candidates forward.", submit: "Approve vendor", label: "Note (optional)", required: false },
  reject: { title: "Reject this vendor?", description: "A rejected vendor cannot be given jobs. You can reopen the review later.", submit: "Reject vendor", label: "Reason", required: true },
  reopen: { title: "Reopen the review?", description: "The vendor goes back to Pending review and cannot be given jobs until it is approved again. The steps keep their results.", submit: "Reopen review", label: "Reason", required: true },
} as const;

function ActionForm({ vendor, action, onDone }: { vendor: Vendor; action: Action; onDone: () => void }) {
  const decide = useDecideVendorStep(vendor.id);
  const approve = useApproveVendor(vendor.id);
  const reject = useRejectVendor(vendor.id);
  const reopen = useReopenVendor(vendor.id);
  const mutation = action.kind === "fail" ? decide : action.kind === "approve" ? approve : action.kind === "reject" ? reject : reopen;
  const copy = COPY[action.kind];
  const [text, setText] = useState("");
  const [textError, setTextError] = useState<string | null>(null);

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const note = text.trim();
    if (copy.required && !note) {
      setTextError("Enter a note.");
      return;
    }
    setTextError(null);
    const done = { onSuccess: () => { toast.success(`${copy.submit}: done.`); onDone(); } };
    if (action.kind === "fail") decide.mutate({ step: action.step, result: "FAILED", note }, done);
    else if (action.kind === "approve") approve.mutate(note || null, done);
    else if (action.kind === "reject") reject.mutate(note, done);
    else reopen.mutate(note, done);
  };

  return (
    <Form error={mutation.error} className="grid gap-4" onSubmit={onSubmit}>
      <DialogHeader>
        <DialogTitle>{copy.title}</DialogTitle>
        <DialogDescription>{copy.description}</DialogDescription>
      </DialogHeader>
      <Field id="vendor-verification-note" name={action.kind === "fail" ? "note" : "reason"} label={copy.label} required={copy.required} error={textError}>
        <Textarea id="vendor-verification-note" value={text} onChange={(event) => setText(event.target.value)} maxLength={MAX_VENDOR_VERIFICATION_NOTE} {...invalidProps("vendor-verification-note", textError)} />
      </Field>
      <FormErrorNote />
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" variant={action.kind === "approve" || action.kind === "reopen" ? "default" : "destructive"} disabled={mutation.isPending}>
          {mutation.isPending ? "Saving…" : copy.submit}
        </Button>
      </DialogFooter>
    </Form>
  );
}
