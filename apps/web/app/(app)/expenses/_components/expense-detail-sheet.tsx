"use client";

import { EXPENSE_CATEGORY_LABEL, EXPENSE_STATUS_LABEL, ROLE_LABEL } from "@fa/shared";
import { Check, X } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Textarea } from "@/components/ui/textarea";
import { errorMessage } from "@/lib/api/errors";
import { formatDateTimeWithYear } from "@/lib/datetime";
import { formatBusinessDate } from "@/lib/dates";
import { formatPaiseFixed } from "@/lib/money";
import { ExpenseStatusBadge } from "./expense-status-badge";
import { expenseCode } from "./format";
import { useDecideExpense, type Expense } from "./queries";

/** One expense: details, the status log, and approve / reject when the API says the user may decide. */
export function ExpenseDetailSheet({ expense, onOpenChange }: { expense: Expense | null; onOpenChange: (open: boolean) => void }) {
  return (
    <Sheet open={expense !== null} onOpenChange={onOpenChange}>
      <SheetContent className="overflow-y-auto sm:max-w-md">
        {expense && <ExpenseDetail key={expense.id} expense={expense} onDone={() => onOpenChange(false)} />}
      </SheetContent>
    </Sheet>
  );
}

function ExpenseDetail({ expense, onDone }: { expense: Expense; onDone: () => void }) {
  const decide = useDecideExpense();
  const [note, setNote] = useState("");
  const [noteError, setNoteError] = useState<string | null>(null);

  const onDecide = (decision: "approve" | "reject") => {
    if (decision === "reject" && !note.trim()) {
      setNoteError("Give a reason for rejecting.");
      return;
    }
    setNoteError(null);
    decide.mutate(
      { id: expense.id, decision, note: note.trim() },
      {
        onSuccess: (decided) => {
          toast.success(`${decided.title} ${EXPENSE_STATUS_LABEL[decided.status].toLowerCase()}.`);
          onDone();
        },
      },
    );
  };

  return (
    <>
      <SheetHeader>
        <p className="font-mono text-xs text-muted-foreground">{expenseCode(expense.code)}</p>
        <SheetTitle>{expense.title}</SheetTitle>
        <SheetDescription>
          {EXPENSE_CATEGORY_LABEL[expense.category]} · spent {formatBusinessDate(expense.spentOn)}
        </SheetDescription>
      </SheetHeader>
      <div className="grid grid-cols-[minmax(0,1fr)] gap-5 px-4">
        <div className="flex items-center justify-between gap-3">
          <p className="tabular text-2xl font-semibold tracking-tight">{formatPaiseFixed(expense.amountPaise)}</p>
          <ExpenseStatusBadge status={expense.status} />
        </div>
        <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2 text-sm">
          <dt className="text-muted-foreground">Logged by</dt>
          <dd>
            {expense.submittedBy.name} · {ROLE_LABEL[expense.submittedBy.role]}
          </dd>
          {expense.notes && (
            <>
              <dt className="text-muted-foreground">Notes</dt>
              <dd className="break-words whitespace-pre-line">{expense.notes}</dd>
            </>
          )}
        </dl>
        <section aria-labelledby="expense-history">
          <h3 id="expense-history" className="text-overline mb-2 text-muted-foreground uppercase">
            History
          </h3>
          <ol className="grid gap-3 border-l pl-4">
            {expense.history.map((change) => (
              <li key={change.id} className="text-sm">
                <p>
                  <span className="font-medium">{change.fromStatus ? EXPENSE_STATUS_LABEL[change.toStatus] : "Logged"}</span> by{" "}
                  {change.changedBy.name}
                </p>
                <p className="text-xs text-muted-foreground">{formatDateTimeWithYear(change.createdAt)}</p>
                {change.note && <p className="mt-1 break-words text-muted-foreground">“{change.note}”</p>}
              </li>
            ))}
          </ol>
        </section>
        {expense.canDecide && (
          <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-2">
            <Label htmlFor="decision-note">Note</Label>
            <Textarea
              id="decision-note"
              value={note}
              onChange={(event) => setNote(event.target.value)}
              maxLength={500}
              placeholder="Optional to approve, needed to reject"
              aria-invalid={noteError ? true : undefined}
              aria-describedby={noteError ? "decision-note-error" : undefined}
            />
            {noteError && (
              <p id="decision-note-error" className="text-xs text-danger">
                {noteError}
              </p>
            )}
          </div>
        )}
        {decide.isError && (
          <p role="alert" className="rounded-md bg-danger-soft px-3 py-2 text-sm text-danger">
            {errorMessage(decide.error)}
          </p>
        )}
      </div>
      {expense.canDecide && (
        <SheetFooter className="sm:flex-row sm:justify-end">
          <Button type="button" variant="outline" disabled={decide.isPending} onClick={() => onDecide("reject")}>
            <X /> Reject
          </Button>
          <Button type="button" disabled={decide.isPending} onClick={() => onDecide("approve")}>
            <Check /> Approve
          </Button>
        </SheetFooter>
      )}
    </>
  );
}
