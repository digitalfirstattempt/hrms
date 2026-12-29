"use client";

import { canApproveRequirement, isOwner, type RequirementApprovalStatus } from "@fa/shared";
import { Check, Send, X } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { ErrorNote } from "@/components/patterns/error-note";
import { Field } from "@/components/patterns/field";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { errorMessage } from "@/lib/api/errors";
import { useCurrentUser } from "@/lib/session";
import { RequirementApprovalBadge } from "./requirement-approval-badge";
import { useRequirementApproval, type Requirement } from "./queries";

/** Longest reason the API takes. */
const MAX_REASON = 500;

const TEXT: Record<RequirementApprovalStatus, string> = {
  NOT_SUBMITTED: "Not released yet. Submit it for approval before you publish it to vendors or add candidates.",
  PENDING: "Waiting for the Owner or the client's Manager to approve it.",
  APPROVED: "Approved. It can be published to vendors and take candidates while it is open.",
  REJECTED: "Rejected. Fix what the reason says, then submit it again.",
};

/** For someone who cannot submit it: who does (T-2567). */
const TEXT_FOR_READER: Partial<Record<RequirementApprovalStatus, string>> = {
  NOT_SUBMITTED: "Not released yet. The client's Manager or the Owner must submit it for approval before it can go to vendors or take candidates.",
  REJECTED: "Rejected. The client's Manager or the Owner can fix it and submit it again.",
};

const OWN_REQUEST = "Waiting for the Owner to approve it. You submitted it, so you cannot approve it yourself.";

/**
 * Review before release (D-234 to D-236). Owner and Managers submit; the Owner or the client's Manager
 * approves or rejects, never the person who submitted it unless they are the Owner (D-235, T-2567). The API decides who may;
 * the buttons and the text only follow the role, the status and `approvalAskedByMe`.
 */
export function RequirementApproval({ requirement, canSubmit, archived }: { requirement: Requirement; canSubmit: boolean; archived: boolean }) {
  const me = useCurrentUser();
  const step = useRequirementApproval(requirement.id);
  const [rejecting, setRejecting] = useState(false);
  const status = requirement.approvalStatus;
  const canSend = canSubmit && !archived && (status === "NOT_SUBMITTED" || status === "REJECTED");
  const ownRequest = requirement.approvalAskedByMe && !isOwner(me.role);
  const canDecide = canApproveRequirement(me.role) && !archived && status === "PENDING" && !ownRequest;
  const text = ownRequest ? OWN_REQUEST : ((!canSubmit && TEXT_FOR_READER[status]) || TEXT[status]);

  const run = (body: Parameters<typeof step.mutate>[0], done: string) =>
    step.mutate(body, {
      onSuccess: () => {
        toast.success(done);
        setRejecting(false);
      },
      onError: (e) => toast.error(errorMessage(e)),
    });

  return (
    <section aria-labelledby="approval-heading" className="grid gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <h3 id="approval-heading" className="text-sm font-semibold">
          Approval
        </h3>
        <RequirementApprovalBadge status={status} />
      </div>
      <p className="text-sm text-muted-foreground">{text}</p>
      {status === "REJECTED" && requirement.approvalNote && <p className="text-sm break-words">Reason: {requirement.approvalNote}</p>}
      {(canSend || canDecide) && (
        <div className="flex flex-wrap gap-2">
          {canSend && (
            <Button type="button" variant="outline" size="sm" disabled={step.isPending} onClick={() => run({ action: "submit-for-approval" }, "Submitted for approval.")}>
              <Send /> Submit for approval
            </Button>
          )}
          {canDecide && (
            <>
              <Button type="button" size="sm" disabled={step.isPending} onClick={() => run({ action: "approve" }, "Approved.")}>
                <Check /> Approve
              </Button>
              <Button type="button" variant="outline" size="sm" disabled={step.isPending} onClick={() => setRejecting(true)}>
                <X /> Reject
              </Button>
            </>
          )}
        </div>
      )}
      <Dialog open={rejecting} onOpenChange={setRejecting}>
        <DialogContent>
          {rejecting && <RejectForm requirement={requirement} pending={step.isPending} error={step.isError ? errorMessage(step.error) : null} onCancel={() => setRejecting(false)} onReject={(reason) => run({ action: "reject", reason }, "Rejected.")} />}
        </DialogContent>
      </Dialog>
    </section>
  );
}

function RejectForm({ requirement, pending, error, onCancel, onReject }: { requirement: Requirement; pending: boolean; error: string | null; onCancel: () => void; onReject: (reason: string) => void }) {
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
        <DialogTitle>Reject {requirement.title}</DialogTitle>
        <DialogDescription>The person who submitted it sees the reason and can submit it again.</DialogDescription>
      </DialogHeader>
      <Field id="reject-reason" label="Reason" required error={reasonError ?? undefined}>
        <Textarea id="reject-reason" name="reason" maxLength={MAX_REASON} rows={3} />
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
