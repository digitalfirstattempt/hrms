"use client";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { describeRate } from "@/lib/deductions";
import { describeEmployerRate } from "@/lib/employer-cost";
import { formatPaiseFixed } from "@/lib/money";
import { earningHint, payslipCode, payslipPartMonth, payslipPeriodPhrase } from "./format";
import type { Payslip } from "./queries";

/**
 * One payslip's pay: gross, each earning and deduction as it stood when the payslip was written
 * (T-750, D-083; T-505, D-077; T-761, D-084), and net pay (earnings - unpaid leave - deductions), then the employer contributions the agency pays on top (T-754, D-086). The amounts are the API's; nothing is worked out here.
 */
export function PayslipDetailDialog({ payslip, onOpenChange }: { payslip: Payslip | null; onOpenChange: (open: boolean) => void }) {
  return (
    <Dialog open={payslip !== null} onOpenChange={onOpenChange}>
      <DialogContent>
        {payslip && (
          <>
            <DialogHeader>
              <DialogTitle>
                <span className="font-mono">{payslipCode(payslip.code)}</span> · {payslip.employee.name}
              </DialogTitle>
              <DialogDescription>
                Pay for {payslipPeriodPhrase(payslip)}.{payslipPartMonth(payslip) && ` ${payslipPartMonth(payslip)}. The final settlement paid the days before.`}
              </DialogDescription>
            </DialogHeader>
            <dl className="grid gap-2 text-sm">
              <Row label="Gross pay" amount={formatPaiseFixed(payslip.grossPaise)} />
              {payslip.earnings.length > 0 && (
                <>
                  {payslip.earnings.map((line) => (
                    <Row key={line.name} label={line.name} hint={earningHint(line)} amount={`+ ${formatPaiseFixed(line.amountPaise)}`} />
                  ))}
                  <Row label="Total earnings" amount={formatPaiseFixed(payslip.totalEarningsPaise)} muted />
                </>
              )}
              {payslip.unpaidLeavePaise > 0 && (
                <Row
                  label="Unpaid leave"
                  hint={`${payslip.unpaidLeaveDays} ${payslip.unpaidLeaveDays === 1 ? "day" : "days"} without pay`}
                  amount={`− ${formatPaiseFixed(payslip.unpaidLeavePaise)}`}
                />
              )}
              {payslip.deductions.length === 0 ? (
                <Row label="Deductions" amount={formatPaiseFixed(0)} muted />
              ) : (
                <>
                  {payslip.deductions.map((line) => (
                    <Row key={line.name} label={line.name} hint={line.tds ? "On the projected yearly income" : describeRate({ ...line, yearlyCapPaise: null })} amount={`− ${formatPaiseFixed(line.amountPaise)}`} />
                  ))}
                  <Row label="Total deductions" amount={`− ${formatPaiseFixed(payslip.deductionsPaise)}`} muted />
                </>
              )}
              <div className="mt-1 border-t pt-3">
                <Row label="Net pay" amount={formatPaiseFixed(payslip.netPaise)} strong />
              </div>
            </dl>
            {payslip.employerContributions.length > 0 && (
              <dl className="grid gap-2 border-t pt-3 text-sm">
                <p className="text-xs text-muted-foreground">Paid by the agency on top of this pay. Not taken from net pay.</p>
                {payslip.employerContributions.map((line) => (
                  <Row key={line.name} label={line.name} hint={describeEmployerRate(line).join(", ")} amount={formatPaiseFixed(line.amountPaise)} />
                ))}
                <Row label="Total employer contributions" amount={formatPaiseFixed(payslip.employerContributionsPaise)} muted />
              </dl>
            )}
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
                Close
              </Button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

function Row({ label, amount, hint, muted, strong }: { label: string; amount: string; hint?: string; muted?: boolean; strong?: boolean }) {
  return (
    <div className="flex items-baseline justify-between gap-4">
      <dt className={muted ? "text-muted-foreground" : strong ? "font-semibold" : undefined}>
        {label}
        {hint && <span className="block text-xs text-muted-foreground">{hint}</span>}
      </dt>
      <dd className={`tabular text-right whitespace-nowrap ${strong ? "text-base font-semibold" : ""}`}>{amount}</dd>
    </div>
  );
}
