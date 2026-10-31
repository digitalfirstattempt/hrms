"use client";

import { useState } from "react";
import { toast } from "sonner";
import { Field, invalidProps } from "@/components/patterns/field";
import { Form, FormErrorNote } from "@/components/patterns/form";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { incentiveCode } from "@/lib/codes";
import { formatPaise } from "@/lib/money";
import { useIncentiveReason, type Incentive, type ReasonAction } from "./queries";

export type ReasonRequest = { action: ReasonAction; incentive: Incentive };

const COPY: Record<ReasonAction, { title: string; description: (incentive: Incentive) => string; placeholder: string; button: string; busy: string; done: string; keep: string }> = {
  reject: {
    title: "Reject",
    description: (i) => `${i.recipient.name} will not be paid ${formatPaise(i.amountPaise)} for this. It is not raised again.`,
    placeholder: "Why it is not paid, for example the target was not met",
    button: "Reject incentive",
    busy: "Rejecting…",
    done: "rejected",
    keep: "Keep it",
  },
  cancel: {
    title: "Cancel",
    description: (i) => `${i.recipient.name} will not be paid ${formatPaise(i.amountPaise)} for this. It is not raised again.`,
    placeholder: "Why it is not owed, for example the candidate left in the first week",
    button: "Cancel incentive",
    busy: "Cancelling…",
    done: "cancelled",
    keep: "Keep it",
  },
  reverse: {
    title: "Reverse the payment of",
    description: (i) => `The ${formatPaise(i.amountPaise)} paid to ${i.recipient.name} is taken back and the incentive is approved again, ready to be paid.`,
    placeholder: "Why it is being reversed, for example paid to the wrong account",
    button: "Reverse payment",
    busy: "Reversing…",
    done: "reversed",
    keep: "Close",
  },
};

/** Reject, cancel or reverse an incentive, always with the reason its audit row keeps (T-783, D-119). */
export function ReasonDialog({ request, onOpenChange }: { request: ReasonRequest | null; onOpenChange: (open: boolean) => void }) {
  return (
    <Dialog open={request !== null} onOpenChange={onOpenChange}>
      <DialogContent>{request && <ReasonForm key={`${request.action}-${request.incentive.id}`} request={request} onDone={() => onOpenChange(false)} />}</DialogContent>
    </Dialog>
  );
}

function ReasonForm({ request: { action, incentive }, onDone }: { request: ReasonRequest; onDone: () => void }) {
  const mutation = useIncentiveReason(action);
  const [reason, setReason] = useState("");
  const [reasonError, setReasonError] = useState<string | null>(null);
  const copy = COPY[action];
  const code = incentiveCode(incentive.code);

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!reason.trim()) {
      setReasonError("Give a reason.");
      return;
    }
    setReasonError(null);
    mutation.mutate(
      { id: incentive.id, reason: reason.trim() },
      {
        onSuccess: () => {
          toast.success(`${code} ${copy.done}.`);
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
        <DialogDescription>{copy.description(incentive)}</DialogDescription>
      </DialogHeader>
      <Field id="incentive-reason" name="reason" label="Reason" required error={reasonError}>
        <Textarea
          id="incentive-reason"
          value={reason}
          onChange={(event) => setReason(event.target.value)}
          maxLength={500}
          placeholder={copy.placeholder}
          {...invalidProps("incentive-reason", reasonError)}
        />
      </Field>
      <FormErrorNote />
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone}>
          {copy.keep}
        </Button>
        <Button type="submit" variant="destructive" disabled={mutation.isPending}>
          {mutation.isPending ? copy.busy : copy.button}
        </Button>
      </DialogFooter>
    </Form>
  );
}
