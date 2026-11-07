"use client";

import { MAX_PAYOUT_APPROVAL_REASON } from "@fa/shared";
import { useState } from "react";
import { toast } from "sonner";
import { Field, invalidProps } from "@/components/patterns/field";
import { Form, FormErrorNote } from "@/components/patterns/form";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { vendorPayoutCode } from "@/lib/codes";
import { formatPaise } from "@/lib/money";
import { useApprovePayoutStep, type VendorPayout } from "./queries";

/** The two approval steps that need a reason (T-850, F-117): put a payout on hold, or take its approval back. */
export type ReasonStep = { payout: VendorPayout; step: "hold" | "revoke-approval" | "override-approve" };

const COPY = {
  hold: {
    title: "Hold payout",
    describe: (code: string, vendor: string, amount: string) => `${vendor} will not be paid ${amount} on ${code} until the hold is released and the payout is approved again.`,
    placeholder: "Why it is held, for example the client has not confirmed the joining",
    action: "Hold payout",
    pending: "Holding…",
    done: (code: string) => `${code} is on hold.`,
  },
  "override-approve": {
    title: "Approve anyway",
    describe: (code: string, vendor: string, amount: string) => `${code} is not eligible yet. As Owner you can approve ${amount} to ${vendor} early. Your reason is kept on the payout's history.`,
    placeholder: "Why this payout is approved before it is eligible",
    action: "Approve anyway",
    pending: "Approving…",
    done: (code: string) => `${code} approved as an exception.`,
  },
  "revoke-approval": {
    title: "Take approval back",
    describe: (code: string, vendor: string, amount: string) => `${code} (${amount} to ${vendor}) can't be paid until it is approved again.`,
    placeholder: "Why the approval is taken back",
    action: "Take approval back",
    pending: "Saving…",
    done: (code: string) => `Approval of ${code} taken back.`,
  },
} as const;

/** Reason dialog for "Hold" and "Take approval back" of a due vendor payout; the audit row keeps the reason. */
export function PayoutApprovalDialog({ target, onOpenChange }: { target: ReasonStep | null; onOpenChange: (open: boolean) => void }) {
  return (
    <Dialog open={target !== null} onOpenChange={onOpenChange}>
      <DialogContent>{target && <ReasonForm key={`${target.payout.id}-${target.step}`} target={target} onDone={() => onOpenChange(false)} />}</DialogContent>
    </Dialog>
  );
}

function ReasonForm({ target, onDone }: { target: ReasonStep; onDone: () => void }) {
  const { payout, step } = target;
  const mutation = useApprovePayoutStep();
  const [reason, setReason] = useState("");
  const [reasonError, setReasonError] = useState<string | null>(null);
  const code = vendorPayoutCode(payout.code);
  const copy = COPY[step];

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!reason.trim()) {
      setReasonError("Give a reason.");
      return;
    }
    setReasonError(null);
    mutation.mutate(
      { id: payout.id, step, reason: reason.trim() },
      {
        onSuccess: () => {
          toast.success(copy.done(code));
          onDone();
        },
      },
    );
  };

  return (
    <Form error={mutation.error} className="grid gap-4" onSubmit={onSubmit}>
      <DialogHeader>
        <DialogTitle>
          {copy.title} {code}?
        </DialogTitle>
        <DialogDescription>{copy.describe(code, payout.vendor.name, formatPaise(payout.outstandingPaise))}</DialogDescription>
      </DialogHeader>
      <Field id="payout-approval-reason" name="reason" label="Reason" required error={reasonError}>
        <Textarea
          id="payout-approval-reason"
          value={reason}
          onChange={(event) => setReason(event.target.value)}
          maxLength={MAX_PAYOUT_APPROVAL_REASON}
          placeholder={copy.placeholder}
          {...invalidProps("payout-approval-reason", reasonError)}
        />
      </Field>
      <FormErrorNote />
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone}>
          Close
        </Button>
        <Button type="submit" disabled={mutation.isPending}>
          {mutation.isPending ? copy.pending : copy.action}
        </Button>
      </DialogFooter>
    </Form>
  );
}
