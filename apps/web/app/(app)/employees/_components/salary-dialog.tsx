"use client";

import { PAYMENT_FREQUENCY_LABEL } from "@fa/shared";
import { useState } from "react";
import { toast } from "sonner";
import { Form, FormErrorNote } from "@/components/patterns/form";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { InputGroup, InputGroupAddon, InputGroupInput, InputGroupText } from "@/components/ui/input-group";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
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
  const [basicText, setBasicText] = useState(employee.basicSalaryPaise == null ? "" : paiseToRupeeInput(employee.basicSalaryPaise));
  const [noticeText, setNoticeText] = useState(employee.noticePeriodDays == null ? "" : String(employee.noticePeriodDays));
  const noticeTrim = noticeText.trim();
  const noticeDays = noticeTrim === "" ? null : /^\d{1,3}$/.test(noticeTrim) && Number(noticeTrim) <= 365 ? Number(noticeTrim) : undefined;
  const noticeInvalid = noticeDays === undefined;
  const paise = rupeeInputToPaise(text);
  const basicPaise = rupeeInputToPaise(basicText);
  const basicTooBig = basicPaise != null && paise != null && basicPaise > paise;
  const basicInvalid = basicPaise === undefined || basicTooBig;
  const grossInvalid = paise === undefined;
  const invalid = grossInvalid || noticeInvalid || basicInvalid;
  const period = PAYMENT_FREQUENCY_LABEL[employee.paymentFrequency].toLowerCase();

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (paise === undefined || noticeDays === undefined || basicPaise === undefined || basicTooBig) return;
    setSalary.mutate(
      { id: employee.id, salaryPaise: paise, basicSalaryPaise: paise === null ? null : basicPaise, noticePeriodDays: noticeDays },
      {
        onSuccess: () => {
          toast.success(paise === null ? `Salary cleared for ${employee.name}.` : `Salary saved for ${employee.name}.`);
          onDone();
        },
      },
    );
  };

  return (
    <Form error={setSalary.error} className="grid gap-4" onSubmit={onSubmit}>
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
            aria-invalid={grossInvalid}
            aria-describedby="salary-hint"
          />
        </InputGroup>
        <p id="salary-hint" className={grossInvalid ? "text-xs text-danger" : "text-xs text-muted-foreground"}>
          {grossInvalid ? "Enter an amount in rupees, with up to two decimals." : `In rupees, paid ${period}. Leave empty to clear it.`}
        </p>
      </div>
      <div className="grid grid-cols-[minmax(0,1fr)] gap-2">
        <Label htmlFor="basicSalary">Basic wage per pay period</Label>
        <InputGroup>
          <InputGroupAddon>
            <InputGroupText>₹</InputGroupText>
          </InputGroupAddon>
          <InputGroupInput
            id="basicSalary"
            inputMode="decimal"
            autoComplete="off"
            value={basicText}
            onChange={(event) => setBasicText(event.target.value)}
            placeholder="17500"
            className="tabular"
            aria-invalid={basicInvalid}
            aria-describedby="basic-hint"
          />
        </InputGroup>
        <p id="basic-hint" className={basicInvalid ? "text-xs text-danger" : "text-xs text-muted-foreground"}>
          {basicTooBig ? "The basic wage can't be more than the gross salary." : basicInvalid ? "Enter an amount in rupees, with up to two decimals." : "Part of the gross. Employer costs set to basic wage use it. Leave empty to use the gross."}
        </p>
      </div>
      <div className="grid grid-cols-[minmax(0,1fr)] gap-2">
        <Label htmlFor="noticePeriod">Notice period (days)</Label>
        <Input id="noticePeriod" inputMode="numeric" autoComplete="off" value={noticeText} onChange={(event) => setNoticeText(event.target.value)} placeholder="30" className="tabular" aria-invalid={noticeInvalid} aria-describedby="notice-hint" />
        <p id="notice-hint" className={noticeInvalid ? "text-xs text-danger" : "text-xs text-muted-foreground"}>
          {noticeInvalid ? "Enter whole days, 0 to 365." : "Used for the notice shortfall in the final settlement. Leave empty for none."}
        </p>
      </div>
      <FormErrorNote />
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" disabled={invalid || setSalary.isPending}>
          {setSalary.isPending ? "Saving…" : "Save"}
        </Button>
      </DialogFooter>
    </Form>
  );
}
