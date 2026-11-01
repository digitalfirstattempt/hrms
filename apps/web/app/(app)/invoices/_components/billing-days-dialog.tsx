"use client";

import { useState } from "react";
import { toast } from "sonner";
import { Field, invalidProps } from "@/components/patterns/field";
import { Form, FormErrorNote } from "@/components/patterns/form";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { formatBusinessDate } from "@/lib/datetime";
import { useSetBillingDays, type BillingDue } from "./queries";

const MAX_DAYS = 3650;

/**
 * "Billing days" for one placement (T-806, D-140): replaces the client's days the joining was
 * scheduled with. The maturity date moves with it; the change is logged with who, from, to and why.
 * Owner and Accounts only (the API enforces it; the caller hides the button for others).
 */
export function BillingDaysDialog({ row, onOpenChange }: { row: BillingDue | null; onOpenChange: (open: boolean) => void }) {
  return (
    <Dialog open={row !== null} onOpenChange={onOpenChange}>
      <DialogContent>{row && <BillingDaysForm key={row.joiningId} row={row} onDone={() => onOpenChange(false)} />}</DialogContent>
    </Dialog>
  );
}

function BillingDaysForm({ row, onDone }: { row: BillingDue; onDone: () => void }) {
  const setDays = useSetBillingDays();
  const [days, setDaysValue] = useState(String(row.billingDays));
  const [daysError, setDaysError] = useState<string | null>(null);
  const [note, setNote] = useState("");

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const value = Number(days);
    if (days.trim() === "" || !Number.isInteger(value) || value < 0 || value > MAX_DAYS) {
      setDaysError(`Enter a whole number from 0 to ${MAX_DAYS}.`);
      return;
    }
    if (value === row.billingDays) {
      setDaysError("These are already the billing days.");
      return;
    }
    setDaysError(null);
    setDays.mutate(
      { joiningId: row.joiningId, billingDays: value, note: note.trim() || undefined },
      {
        onSuccess: (result) => {
          toast.success(`${row.candidate.name} now matures on ${formatBusinessDate(result.maturesOn)}.`);
          onDone();
        },
      },
    );
  };

  return (
    <Form error={setDays.error} className="grid gap-4" onSubmit={onSubmit}>
      <DialogHeader>
        <DialogTitle>Billing days for {row.candidate.name}</DialogTitle>
        <DialogDescription>
          This placement was scheduled with {row.billingDays} billing {row.billingDays === 1 ? "day" : "days"} from {row.client.name}. The new days apply to this placement only; the client keeps theirs.
        </DialogDescription>
      </DialogHeader>
      <Field id="billingDays" label="Billing days" required error={daysError} hint={`Joined ${formatBusinessDate(row.joiningDate)}. It matures that many days later.`}>
        <Input
          id="billingDays"
          name="billingDays"
          type="number"
          min={0}
          max={MAX_DAYS}
          step={1}
          value={days}
          onChange={(event) => setDaysValue(event.target.value)}
          className="tabular"
          {...invalidProps("billingDays", daysError)}
        />
      </Field>
      <Field id="billing-days-note" name="note" label="Reason">
        <Textarea id="billing-days-note" value={note} onChange={(event) => setNote(event.target.value)} maxLength={500} placeholder="Why this placement differs (optional)" />
      </Field>
      <FormErrorNote />
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" disabled={setDays.isPending}>
          {setDays.isPending ? "Saving…" : "Save billing days"}
        </Button>
      </DialogFooter>
    </Form>
  );
}
