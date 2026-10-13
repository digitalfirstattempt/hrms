"use client";

import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { errorMessage } from "@/lib/api/errors";
import { formatMonth } from "@/lib/datetime";
import { payslipCode } from "./format";
import { useVoidPayslip, type Payslip } from "./queries";

/**
 * "Void payslip" (T-507, D-030): confirms voiding a wrong payslip, with the reason the audit row keeps.
 * The payslip is hidden; running payroll for the month again writes a new one from the current salary.
 */
export function VoidPayslipDialog({ payslip, onOpenChange }: { payslip: Payslip | null; onOpenChange: (open: boolean) => void }) {
  return (
    <Dialog open={payslip !== null} onOpenChange={onOpenChange}>
      <DialogContent>
        {payslip && <VoidForm key={payslip.id} payslip={payslip} onDone={() => onOpenChange(false)} />}
      </DialogContent>
    </Dialog>
  );
}

function VoidForm({ payslip, onDone }: { payslip: Payslip; onDone: () => void }) {
  const voidPayslip = useVoidPayslip();
  const [reason, setReason] = useState("");
  const [reasonError, setReasonError] = useState<string | null>(null);
  const code = payslipCode(payslip.code);
  const month = formatMonth(payslip.month);

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!reason.trim()) {
      setReasonError("Give a reason for voiding.");
      return;
    }
    setReasonError(null);
    voidPayslip.mutate(
      { id: payslip.id, reason: reason.trim() },
      {
        onSuccess: () => {
          toast.success(`${code} voided. Run payroll for ${month} to issue it again.`);
          onDone();
        },
      },
    );
  };

  return (
    <form className="grid gap-4" onSubmit={onSubmit}>
      <DialogHeader>
        <DialogTitle>Void payslip {code}?</DialogTitle>
        <DialogDescription>
          {payslip.employee.name}&apos;s payslip for {month} is hidden and can&apos;t be downloaded. Run payroll for {month} again to issue a new one from their salary then. This can&apos;t be undone.
        </DialogDescription>
      </DialogHeader>
      <div className="grid grid-cols-[minmax(0,1fr)] gap-2">
        <Label htmlFor="void-reason">
          Reason <span className="text-danger">*</span>
        </Label>
        <Textarea
          id="void-reason"
          value={reason}
          onChange={(event) => setReason(event.target.value)}
          maxLength={500}
          placeholder="What was wrong with it"
          aria-invalid={reasonError ? true : undefined}
          aria-describedby={reasonError ? "void-reason-error" : undefined}
        />
        {reasonError && (
          <p id="void-reason-error" className="text-xs text-danger">
            {reasonError}
          </p>
        )}
      </div>
      {voidPayslip.isError && (
        <p role="alert" className="rounded-md bg-danger-soft px-3 py-2 text-sm text-danger">
          {errorMessage(voidPayslip.error)}
        </p>
      )}
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" variant="destructive" disabled={voidPayslip.isPending}>
          {voidPayslip.isPending ? "Voiding…" : "Void payslip"}
        </Button>
      </DialogFooter>
    </form>
  );
}
