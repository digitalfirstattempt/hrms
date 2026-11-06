"use client";

import { DISBURSEMENT_STATUS_LABEL, MAX_DISBURSEMENT_REASON, type DisbursementStatus } from "@fa/shared";
import { Undo2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Form, FormErrorNote } from "@/components/patterns/form";
import { LoadError } from "@/components/patterns/load-error";
import { StatusBadge, type Tone } from "@/components/patterns/status-badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { formatBusinessDate, formatDateTime } from "@/lib/datetime";
import { formatPaise } from "@/lib/money";
import { useDisbursements, useReverseDisbursement, type Disbursement, type ReconciliationRow } from "./disbursement-queries";
import { payslipCode, payslipPeriodPhrase } from "./format";

const STATUS_TONE: Record<DisbursementStatus, Tone> = { PAID: "success", FAILED: "danger", REVERSED: "warning" };

/** The payment trail of one payslip (T-902): every payment, refusal and reversal with the bank reference, and a reversal for a paid one. */
export function DisbursementHistoryDialog({ row, onOpenChange }: { row: ReconciliationRow | null; onOpenChange: (open: boolean) => void }) {
  return (
    <Dialog open={row !== null} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-2xl">{row && <History key={row.id} row={row} />}</DialogContent>
    </Dialog>
  );
}

function History({ row }: { row: ReconciliationRow }) {
  const { data, isPending, error } = useDisbursements(row.id);
  const [reversing, setReversing] = useState<Disbursement | null>(null);

  return (
    <div className="grid gap-4">
      <DialogHeader>
        <DialogTitle>Payments for {payslipCode(row.code)}</DialogTitle>
        <DialogDescription>
          {row.employee.name}, {payslipPeriodPhrase(row)}. Net pay {formatPaise(row.netPaise)}.
        </DialogDescription>
      </DialogHeader>
      {error ? (
        <LoadError error={error} />
      ) : isPending ? (
        <div className="grid gap-2">
          {[0, 1].map((i) => (
            <Skeleton key={i} className="h-14" />
          ))}
        </div>
      ) : data.items.length === 0 ? (
        <p className="text-sm text-muted-foreground">Nothing has been recorded for this payslip yet.</p>
      ) : (
        <ul className="grid gap-2">
          {data.items.map((item) => (
            <li key={item.id} className="flex flex-wrap items-start justify-between gap-2 rounded-lg border p-3 text-sm">
              <div className="min-w-0">
                <p className="flex flex-wrap items-center gap-2">
                  <StatusBadge tone={STATUS_TONE[item.status]}>{DISBURSEMENT_STATUS_LABEL[item.status]}</StatusBadge>
                  <span className="tabular font-medium">{formatPaise(item.amountPaise)}</span>
                  <span className="font-mono text-xs break-all">{item.reference}</span>
                </p>
                <p className="mt-1 text-xs text-muted-foreground">
                  {formatBusinessDate(item.paidOn)} · recorded by {item.recordedBy.name}
                </p>
                {item.failureReason && <p className="mt-1 text-xs">Bank&apos;s reason: {item.failureReason}</p>}
                {item.status === "REVERSED" && item.reversedBy && item.reversedAt && (
                  <p className="mt-1 text-xs">
                    Reversed by {item.reversedBy.name}, {formatDateTime(item.reversedAt)}: {item.reverseReason}
                  </p>
                )}
              </div>
              {item.status === "PAID" && (
                <Button variant="outline" size="sm" onClick={() => setReversing(item)} aria-label={`Reverse the ${formatPaise(item.amountPaise)} payment ${item.reference}`}>
                  <Undo2 /> Reverse
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
      <Dialog open={reversing !== null} onOpenChange={(open) => !open && setReversing(null)}>
        <DialogContent>{reversing && <ReverseForm key={reversing.id} item={reversing} onDone={() => setReversing(null)} />}</DialogContent>
      </Dialog>
    </div>
  );
}

function ReverseForm({ item, onDone }: { item: Disbursement; onDone: () => void }) {
  const reverse = useReverseDisbursement();
  const [reason, setReason] = useState("");
  const [reasonError, setReasonError] = useState<string | null>(null);

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!reason.trim()) {
      setReasonError("Give a reason for the reversal.");
      return;
    }
    setReasonError(null);
    reverse.mutate(
      { id: item.id, reason: reason.trim() },
      {
        onSuccess: () => {
          toast.success(`${formatPaise(item.amountPaise)} reversed. It is owed again.`);
          onDone();
        },
      },
    );
  };

  return (
    <Form error={reverse.error} className="grid gap-4" onSubmit={onSubmit}>
      <DialogHeader>
        <DialogTitle>Reverse this payment?</DialogTitle>
        <DialogDescription>
          {formatPaise(item.amountPaise)} under {item.reference} goes back onto what is owed on the payslip. The row stays in the history. Use this when the bank took the money back.
        </DialogDescription>
      </DialogHeader>
      <div className="grid grid-cols-[minmax(0,1fr)] gap-2">
        <label htmlFor="reverse-reason" className="text-sm font-medium">
          Reason <span className="text-danger">*</span>
        </label>
        <Textarea
          id="reverse-reason"
          value={reason}
          maxLength={MAX_DISBURSEMENT_REASON}
          onChange={(event) => setReason(event.target.value)}
          placeholder="Why the money came back"
          aria-invalid={reasonError ? true : undefined}
          aria-describedby={reasonError ? "reverse-reason-error" : undefined}
        />
        {reasonError && (
          <p id="reverse-reason-error" className="text-xs text-danger">
            {reasonError}
          </p>
        )}
      </div>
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
