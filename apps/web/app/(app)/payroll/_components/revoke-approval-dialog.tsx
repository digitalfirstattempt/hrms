"use client";

import { useState } from "react";
import { toast } from "sonner";
import { Form, FormErrorNote } from "@/components/patterns/form";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { payslipCode } from "./format";
import { useRevokePayslipApproval, type ReconciliationRow } from "./disbursement-queries";

/**
 * "Revoke approval" (T-1022, D-1121): takes one payslip back to "Awaiting approval", with the reason the audit row keeps.
 * The API refuses once any bank payment is recorded; its sentence shows here.
 */
export function RevokeApprovalDialog({ row, onOpenChange }: { row: ReconciliationRow | null; onOpenChange: (open: boolean) => void }) {
  return (
    <Dialog open={row !== null} onOpenChange={onOpenChange}>
      <DialogContent>{row && <RevokeForm key={row.id} row={row} onDone={() => onOpenChange(false)} />}</DialogContent>
    </Dialog>
  );
}

function RevokeForm({ row, onDone }: { row: ReconciliationRow; onDone: () => void }) {
  const revoke = useRevokePayslipApproval();
  const [reason, setReason] = useState("");
  const [reasonError, setReasonError] = useState<string | null>(null);
  const code = payslipCode(row.code);

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!reason.trim()) {
      setReasonError("Give a reason for revoking the approval.");
      return;
    }
    setReasonError(null);
    revoke.mutate(
      { payslipIds: [row.id], reason: reason.trim() },
      {
        onSuccess: () => {
          toast.success(`Approval of ${code} revoked.`);
          onDone();
        },
      },
    );
  };

  return (
    <Form error={revoke.error} className="grid gap-4" onSubmit={onSubmit}>
      <DialogHeader>
        <DialogTitle>Revoke approval of {code}?</DialogTitle>
        <DialogDescription>
          {row.employee.name}&apos;s payslip goes back to awaiting approval and no payment can be recorded until it is approved again. This is only possible before any bank payment.
        </DialogDescription>
      </DialogHeader>
      <div className="grid grid-cols-[minmax(0,1fr)] gap-2">
        <Label htmlFor="revoke-reason">
          Reason <span className="text-danger">*</span>
        </Label>
        <Textarea
          id="revoke-reason"
          value={reason}
          onChange={(event) => setReason(event.target.value)}
          maxLength={500}
          placeholder="Why it should not be paid yet"
          aria-invalid={reasonError ? true : undefined}
          aria-describedby={reasonError ? "revoke-reason-error" : undefined}
        />
        {reasonError && (
          <p id="revoke-reason-error" className="text-xs text-danger">
            {reasonError}
          </p>
        )}
      </div>
      <FormErrorNote />
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" variant="destructive" disabled={revoke.isPending}>
          {revoke.isPending ? "Revoking…" : "Revoke approval"}
        </Button>
      </DialogFooter>
    </Form>
  );
}
