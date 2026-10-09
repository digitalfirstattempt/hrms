"use client";

import { PAYMENT_FREQUENCY_LABEL } from "@fa/shared";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { InputGroup, InputGroupAddon, InputGroupInput, InputGroupText } from "@/components/ui/input-group";
import { Label } from "@/components/ui/label";
import { errorMessage } from "@/lib/api/errors";
import { paiseToRupeeInput, rupeeInputToPaise } from "@/lib/money";
import { useSetSalary, type Employee } from "./queries";

/** "Set salary" (F-050, T-406): Owner and Accounts only; the API checks it again (D-014). */
export function SalaryDialog({ employee, onOpenChange }: { employee: Employee | null; onOpenChange: (open: boolean) => void }) {
  return (
    <Dialog open={employee !== null} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Set salary</DialogTitle>
          <DialogDescription>Only the Owner and Accounts can see or change it. Every change is logged.</DialogDescription>
        </DialogHeader>
        {employee && <SalaryForm key={employee.id} employee={employee} onDone={() => onOpenChange(false)} />}
      </DialogContent>
    </Dialog>
  );
}

function SalaryForm({ employee, onDone }: { employee: Employee; onDone: () => void }) {
  const setSalary = useSetSalary();
  const [text, setText] = useState(employee.salaryPaise == null ? "" : paiseToRupeeInput(employee.salaryPaise));
  const paise = rupeeInputToPaise(text);
  const invalid = paise === undefined;
  const period = PAYMENT_FREQUENCY_LABEL[employee.paymentFrequency].toLowerCase();

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (paise === undefined) return;
    setSalary.mutate(
      { id: employee.id, salaryPaise: paise },
      {
        onSuccess: () => {
          toast.success(paise === null ? `Salary cleared for ${employee.name}.` : `Salary saved for ${employee.name}.`);
          onDone();
        },
      },
    );
  };

  return (
    <form className="grid gap-4" onSubmit={onSubmit}>
      <div className="rounded-lg bg-muted px-3 py-2 text-sm">
        <p className="font-medium">{employee.name}</p>
        <p className="text-muted-foreground">Paid {period}</p>
      </div>
      <div className="grid grid-cols-[minmax(0,1fr)] gap-2">
        <Label htmlFor="salary">Gross salary per pay period</Label>
        <InputGroup>
          <InputGroupAddon>
            <InputGroupText>₹</InputGroupText>
          </InputGroupAddon>
          <InputGroupInput
            id="salary"
            inputMode="decimal"
            autoComplete="off"
            value={text}
            onChange={(event) => setText(event.target.value)}
            placeholder="35000"
            className="tabular"
            aria-invalid={invalid}
            aria-describedby="salary-hint"
          />
        </InputGroup>
        <p id="salary-hint" className={invalid ? "text-xs text-danger" : "text-xs text-muted-foreground"}>
          {invalid ? "Enter an amount in rupees, with up to two decimals." : `In rupees, paid ${period}. Leave empty to clear it.`}
        </p>
      </div>
      {setSalary.isError && (
        <p role="alert" className="rounded-md bg-danger-soft px-3 py-2 text-sm text-danger">
          {errorMessage(setSalary.error)}
        </p>
      )}
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" disabled={invalid || setSalary.isPending}>
          {setSalary.isPending ? "Saving…" : "Save salary"}
        </Button>
      </DialogFooter>
    </form>
  );
}
