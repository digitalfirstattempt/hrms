"use client";

import { EARNING_COMPONENTS_MAX } from "@fa/shared";
import { BadgePlus } from "lucide-react";
import { EarningDialog } from "./earning-dialog";
import { useArchiveEarning, useEarningChanges, useEarningComponents } from "./earning-queries";
import { PayComponentChangeLog } from "./pay-component-change-log";
import { PayComponentSection } from "./pay-component-section";

/**
 * Owner-only "Payroll earnings" (T-750, D-083): the incentives and allowances added to gross pay on every payslip
 * the next payroll run writes. None exist until the Owner adds them, so payslips have no earnings.
 */
export function EarningsSection() {
  return (
    <PayComponentSection
      noun="earning"
      title="Payroll earnings"
      description="What is added to gross pay on each payslip, such as a conveyance allowance or an incentive. You enter the amounts; none are built in. Every active earning goes to every monthly-paid person. A change applies to payslips written after it and is logged below."
      icon={BadgePlus}
      emptyHint="Payslips show gross pay only. Add an incentive or allowance to start adding it."
      archiveDescription="Payslips written from now on won't add it. Payslips already issued keep it."
      max={EARNING_COMPONENTS_MAX}
      useList={useEarningComponents}
      useArchive={useArchiveEarning}
      renderDialog={(state) => <EarningDialog {...state} />}
      changeLog={<PayComponentChangeLog noun="earning" useChanges={useEarningChanges} />}
    />
  );
}
