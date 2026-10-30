"use client";

import { useState } from "react";
import { toast } from "sonner";
import { Field, invalidProps } from "@/components/patterns/field";
import { Form, FormErrorNote } from "@/components/patterns/form";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { vendorPayoutCode } from "@/lib/codes";
import { formatPaise } from "@/lib/money";
import { useCancelPayout, type VendorPayout } from "./queries";

/**
 * "Cancel payout" of a due vendor payout (T-765, D-100): confirms that the vendor is no longer owed it (an early
 * leaver still at Joined), with the reason the payout and the audit row keep. It can't be undone; a paid payout is
 * never cancelled, so the action shows on due rows only.
 */
export function CancelPayoutDialog({ payout, onOpenChange }: { payout: VendorPayout | null; onOpenChange: (open: boolean) => void }) {
  return (
    <Dialog open={payout !== null} onOpenChange={onOpenChange}>
      <DialogContent>{payout && <CancelForm key={payout.id} payout={payout} onDone={() => onOpenChange(false)} />}</DialogContent>
    </Dialog>
  );
}

function CancelForm({ payout, onDone }: { payout: VendorPayout; onDone: () => void }) {
  const cancel = useCancelPayout();
  const [reason, setReason] = useState("");
  const [reasonError, setReasonError] = useState<string | null>(null);
  const code = vendorPayoutCode(payout.code);

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!reason.trim()) {
      setReasonError("Give a reason for cancelling.");
      return;
    }
    setReasonError(null);
    cancel.mutate(
      { id: payout.id, reason: reason.trim() },
      {
        onSuccess: () => {
          toast.success(`${code} cancelled. ${payout.vendor.name} is no longer owed it.`);
          onDone();
        },
      },
    );
  };

  return (
    <Form error={cancel.error} className="grid gap-4" onSubmit={onSubmit}>
      <DialogHeader>
        <DialogTitle>Cancel payout {code}?</DialogTitle>
        <DialogDescription>
          {payout.vendor.name} will no longer be owed {formatPaise(payout.amountPaise)} for {payout.candidate.name}. This can&apos;t be undone.
        </DialogDescription>
      </DialogHeader>
      <Field id="cancel-payout-reason" name="reason" label="Reason" required error={reasonError}>
        <Textarea
          id="cancel-payout-reason"
          value={reason}
          onChange={(event) => setReason(event.target.value)}
          maxLength={500}
          placeholder="Why it is not owed, for example the candidate left in the first week"
          {...invalidProps("cancel-payout-reason", reasonError)}
        />
      </Field>
      <FormErrorNote />
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone}>
          Keep payout
        </Button>
        <Button type="submit" variant="destructive" disabled={cancel.isPending}>
          {cancel.isPending ? "Cancelling…" : "Cancel payout"}
        </Button>
      </DialogFooter>
    </Form>
  );
}
