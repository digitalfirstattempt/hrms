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
import { useReversePayout, type VendorPayout } from "./queries";

/**
 * "Reverse payment" of a vendor payout (T-514, D-100): confirms taking back a wrongly recorded payment, with the
 * reason the audit row keeps. The payout is owed again (or cancelled, if the candidate has left Joined since). It
 * can't be undone; mark it paid again if the payment was right.
 */
export function ReversePayoutDialog({ payout, onOpenChange }: { payout: VendorPayout | null; onOpenChange: (open: boolean) => void }) {
  return (
    <Dialog open={payout !== null} onOpenChange={onOpenChange}>
      <DialogContent>{payout && <ReverseForm key={payout.id} payout={payout} onDone={() => onOpenChange(false)} />}</DialogContent>
    </Dialog>
  );
}

function ReverseForm({ payout, onDone }: { payout: VendorPayout; onDone: () => void }) {
  const reverse = useReversePayout();
  const [reason, setReason] = useState("");
  const [reasonError, setReasonError] = useState<string | null>(null);
  const code = vendorPayoutCode(payout.code);

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!reason.trim()) {
      setReasonError("Give a reason for reversing.");
      return;
    }
    setReasonError(null);
    reverse.mutate(
      { id: payout.id, reason: reason.trim() },
      {
        onSuccess: (reversed) => {
          toast.success(reversed.status === "CANCELLED" ? `${code} reversed and cancelled: the candidate is no longer at Joined.` : `${code} reversed. ${payout.vendor.name} is owed it again.`);
          onDone();
        },
      },
    );
  };

  return (
    <Form error={reverse.error} className="grid gap-4" onSubmit={onSubmit}>
      <DialogHeader>
        <DialogTitle>Reverse payment of {code}?</DialogTitle>
        <DialogDescription>
          The {formatPaise(payout.amountPaise)} paid to {payout.vendor.name} for {payout.candidate.name} is taken back, and the payout is owed again. This can&apos;t be undone.
        </DialogDescription>
      </DialogHeader>
      <Field id="reverse-payout-reason" name="reason" label="Reason" required error={reasonError}>
        <Textarea
          id="reverse-payout-reason"
          value={reason}
          onChange={(event) => setReason(event.target.value)}
          maxLength={500}
          placeholder="Why it is being reversed, for example paid to the wrong account"
          {...invalidProps("reverse-payout-reason", reasonError)}
        />
      </Field>
      <FormErrorNote />
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" variant="destructive" disabled={reverse.isPending}>
          {reverse.isPending ? "Reversing…" : "Reverse payment"}
        </Button>
      </DialogFooter>
    </Form>
  );
}
