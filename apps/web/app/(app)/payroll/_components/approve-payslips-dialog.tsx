"use client";

import { toast } from "sonner";
import { Form, FormErrorNote } from "@/components/patterns/form";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { formatMonth } from "@/lib/datetime";
import { formatPaise } from "@/lib/money";
import { useApprovePayslips, type AwaitingApproval } from "./disbursement-queries";

/** "1 payslip" or "12 payslips". */
const payslips = (count: number) => `${count} ${count === 1 ? "payslip" : "payslips"}`;

/** Who else must act, or null when nothing is left to another approver. */
export function otherApproverNote(count: number): string | null {
  return count > 0 ? `${payslips(count)} you ran yourself ${count === 1 ? "needs" : "need"} another approver.` : null;
}

/**
 * Confirms "Approve for payment" for a whole month (T-2508, D-22508b): it names the month, how many payslips and their net pay, whatever
 * the filters show. The same count and amount go with the request, so the API refuses when the set changed in between.
 */
export function ApprovePayslipsDialog({ month, awaiting, open, onOpenChange }: { month: string; awaiting: AwaitingApproval; open: boolean; onOpenChange: (open: boolean) => void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <ApproveForm month={month} awaiting={awaiting} onDone={() => onOpenChange(false)} />
      </DialogContent>
    </Dialog>
  );
}

function ApproveForm({ month, awaiting, onDone }: { month: string; awaiting: AwaitingApproval; onDone: () => void }) {
  const approve = useApprovePayslips();
  const left = otherApproverNote(awaiting.needOtherApprover);

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    approve.mutate(
      { month, expected: { count: awaiting.count, netPaise: awaiting.netPaise } },
      {
        onSuccess: (result) => {
          toast.success([`${payslips(result.approved)} approved for payment.`, otherApproverNote(result.needOtherApprover)].filter(Boolean).join(" "));
          onDone();
        },
      },
    );
  };

  return (
    <Form error={approve.error} className="grid gap-4" onSubmit={onSubmit}>
      <DialogHeader>
        <DialogTitle>
          Approve {payslips(awaiting.count)} for {formatMonth(month)}?
        </DialogTitle>
        <DialogDescription>
          Net pay {formatPaise(awaiting.netPaise)}. This is every payslip of the month that waits for approval, not only the ones the search or filters show. After this the bank payments can be recorded.
          {left && ` ${left}`}
        </DialogDescription>
      </DialogHeader>
      <FormErrorNote />
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" disabled={awaiting.count === 0 || approve.isPending}>
          {approve.isPending ? "Approving…" : "Approve for payment"}
        </Button>
      </DialogFooter>
    </Form>
  );
}
