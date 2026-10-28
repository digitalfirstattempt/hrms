"use client";

import { useState } from "react";
import { toast } from "sonner";
import { Form, FormErrorNote } from "@/components/patterns/form";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { currentMonthInIndia, formatBusinessDate, formatMonth, isMonday, mondayOf, todayInIndia } from "@/lib/datetime";
import { formatPaise } from "@/lib/money";
import { useRunPayroll, type PayrollRun } from "./queries";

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

/** The toast after a run: what was written, and who still needs a salary. */
function summary(result: PayrollRun) {
  const period = result.weekStart ? `the week of ${formatBusinessDate(result.weekStart)}` : formatMonth(result.month);
  const created = result.created === 1 ? "1 payslip" : `${result.created} payslips`;
  const parts = [result.created > 0 ? `Wrote ${created} for ${period}.` : `No new payslips for ${period}.`];
  if (result.created > 0 && result.employerContributionsPaise > 0) parts.push(`Cost to the agency: ${formatPaise(result.agencyCostPaise)} (pay plus employer contributions).`);
  if (result.alreadyGenerated > 0) parts.push(`${result.alreadyGenerated} already had one.`);
  if (result.missingSalary > 0) parts.push(`${result.missingSalary} without a salary were skipped.`);
  if (result.negativeNet > 0) {
    const names = result.negativeNetPeople.join(", ");
    const more = result.negativeNet > result.negativeNetPeople.length ? " and others" : "";
    parts.push(`${result.negativeNet} skipped because their deductions are more than their pay and earnings (${names}${more}). Lower a deduction in Settings or raise their salary, then run again.`);
  }
  return parts.join(" ");
}

function RunForm({ onCancel, onDone }: { onCancel: () => void; onDone: (month: string) => void }) {
  const run = useRunPayroll();
  const latest = currentMonthInIndia();
  const [weekly, setWeekly] = useState(false);
  const [month, setMonth] = useState(latest);
  const today = todayInIndia();
  const [week, setWeek] = useState(mondayOf(today));
  const ready = weekly ? isMonday(week) && week <= today : month !== "";

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    run.mutate(weekly ? { week } : { month }, {
      onSuccess: (result) => {
        toast.success(summary(result));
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
            A Monday, not later than today. Weekly payslips are the weekly salary only: no earnings or deductions yet.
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
