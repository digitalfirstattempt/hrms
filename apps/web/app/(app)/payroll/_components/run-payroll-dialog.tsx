"use client";

import { useState } from "react";
import { toast } from "sonner";
import { Form, FormErrorNote } from "@/components/patterns/form";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { currentMonthInIndia, isMonday, mondayOf, todayInIndia } from "@/lib/datetime";
import { useRunPayroll } from "./queries";
import { canRun, runSummary } from "./run-payroll";

/** "Run payroll" (T-504): writes a month's payslips from each monthly employee's salary (D-027), or a week's from each weekly employee's (T-506, D-093). */
export function RunPayrollDialog({ open, onOpenChange, onDone }: { open: boolean; onOpenChange: (open: boolean) => void; onDone: (month: string) => void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Run payroll</DialogTitle>
          <DialogDescription>
            Writes a payslip for everyone paid monthly (or, for a week, everyone paid weekly), from their salary today. People who already have one for the period keep it; a voided one is written again.
          </DialogDescription>
        </DialogHeader>
        {open && (
          <RunForm
            onCancel={() => onOpenChange(false)}
            onDone={(month) => {
              onOpenChange(false);
              onDone(month);
            }}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

function RunForm({ onCancel, onDone }: { onCancel: () => void; onDone: (month: string) => void }) {
  const run = useRunPayroll();
  const latest = currentMonthInIndia();
  const [weekly, setWeekly] = useState(false);
  const [month, setMonth] = useState(latest);
  const today = todayInIndia();
  const [week, setWeek] = useState(mondayOf(today));
  const ready = canRun({ weekly, month, week, today });

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    run.mutate(weekly ? { week } : { month }, {
      onSuccess: (result) => {
        toast.success(runSummary(result));
        onDone(result.month);
      },
    });
  };

  return (
    <Form error={run.error} className="grid gap-4" onSubmit={onSubmit}>
      <fieldset className="grid grid-cols-[minmax(0,1fr)] gap-2">
        <legend className="mb-2 text-sm font-medium">Paid</legend>
        <div className="flex flex-wrap gap-4 text-sm">
          <label className="inline-flex items-center gap-2">
            <input type="radio" name="payroll-frequency" checked={!weekly} onChange={() => setWeekly(false)} /> Monthly
          </label>
          <label className="inline-flex items-center gap-2">
            <input type="radio" name="payroll-frequency" checked={weekly} onChange={() => setWeekly(true)} /> Weekly
          </label>
        </div>
      </fieldset>
      {weekly ? (
        <div className="grid grid-cols-[minmax(0,1fr)] gap-2">
          <Label htmlFor="payroll-week">
            Week starting on <span className="text-danger">*</span>
          </Label>
          <Input id="payroll-week" type="date" required max={today} value={week} onChange={(event) => setWeek(event.target.value)} aria-describedby="payroll-week-hint" aria-invalid={week !== "" && !isMonday(week)} />
          <p id="payroll-week-hint" className="text-xs text-muted-foreground">
            A Monday, not later than today. Monthly earnings and deductions are split across the Mondays of the month.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-[minmax(0,1fr)] gap-2">
          <Label htmlFor="payroll-month">
            Month <span className="text-danger">*</span>
          </Label>
          <Input id="payroll-month" type="month" required max={latest} value={month} onChange={(event) => setMonth(event.target.value)} aria-describedby="payroll-month-hint" />
          <p id="payroll-month-hint" className="text-xs text-muted-foreground">
            Up to the current month. People paid weekly are paid by the week.
          </p>
        </div>
      )}
      <FormErrorNote />
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" disabled={!ready || run.isPending}>
          {run.isPending ? "Running…" : "Run payroll"}
        </Button>
      </DialogFooter>
    </Form>
  );
}
