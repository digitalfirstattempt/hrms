"use client";

import { formatMonth } from "@/lib/datetime";
import { formatPaise } from "@/lib/money";
import { usePayrollCost } from "./queries";

/**
 * What the month's payslips cost the agency (T-754, D-086): pay and earnings plus the employer contributions
 * (the API adds it up). Hidden while loading, on an error, or when the month has no payslips: the list shows those.
 */
export function PayrollCostCard({ month }: { month: string }) {
  const { data } = usePayrollCost(month);
  if (!data || data.payslips === 0) return null;
  return (
    <section aria-label={`Payroll cost for ${formatMonth(month)}`} className="rounded-xl border bg-card px-4 py-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p className="text-sm text-muted-foreground">Payroll cost for {formatMonth(month)}</p>
        <p className="tabular text-lg font-semibold">{formatPaise(data.agencyCostPaise)}</p>
      </div>
      <dl className="mt-2 grid gap-1 text-sm">
        <CostRow label="Gross pay" amount={data.grossPaise} />
        {data.earningsPaise > 0 && <CostRow label="Earnings" amount={data.earningsPaise} />}
        {data.unpaidLeavePaise > 0 && <CostRow label="Unpaid leave" amount={-data.unpaidLeavePaise} />}
        {data.contributions.map((line) => (
          <CostRow key={line.name} label={line.name} amount={line.amountPaise} />
        ))}
      </dl>
    </section>
  );
}

function CostRow({ label, amount }: { label: string; amount: number }) {
  return (
    <div className="flex items-baseline justify-between gap-4">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="tabular whitespace-nowrap">{formatPaise(amount)}</dd>
    </div>
  );
}
