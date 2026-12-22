"use client";

import { STATUTORY_LAYOUTS, STATUTORY_LAYOUT_LABEL } from "@fa/shared";
import { Download } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { errorMessage } from "@/lib/api/errors";
import { formatMonth } from "@/lib/datetime";
import { formatPaise } from "@/lib/money";
import { useDownloadStatutoryReturn, usePayrollCost } from "./queries";

/**
 * What the month's pay cost the agency (T-754, D-086): pay and earnings plus the employer contributions, and the approved final
 * settlements on their own line (D-22508b). The API adds it up. Hidden while loading, on an error, or when the month paid nobody: the list shows those.
 */
export function PayrollCostCard({ month }: { month: string }) {
  const { data } = usePayrollCost(month);
  const download = useDownloadStatutoryReturn();
  if (!data || (data.payslips === 0 && data.settlements === 0)) return null;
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
        {data.settlements > 0 && <CostRow label={`Final settlements (${data.settlements})`} amount={data.settlementPaise} />}
      </dl>
      <p className="mt-2 text-xs text-muted-foreground">Everyone paid, weekly staff included. The cost sheet leaves out weekly pay and the pay of people not deployed at a client, and says how much.</p>
      {data.statutoryPayslips > 0 && (
        <div className="mt-3 grid justify-items-start gap-1">
          <div className="flex flex-wrap gap-2">
            {STATUTORY_LAYOUTS.map((layout) => (
              <Button
                key={layout}
                variant="outline"
                size="sm"
                disabled={download.isPending}
                onClick={() => download.mutate({ month, layout }, { onError: (err) => toast.error(errorMessage(err)) })}
              >
                <Download aria-hidden /> {STATUTORY_LAYOUT_LABEL[layout]}
              </Button>
            ))}
          </div>
          <p className="text-xs text-muted-foreground">
            Open in Excel with the UAN and ESIC number columns set to Text, or import the CSV, so long numbers keep every digit. The ECR and ESIC files follow the portal layouts: upload them as they are.
          </p>
        </div>
      )}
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
