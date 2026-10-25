"use client";

import { EMPLOYER_CONTRIBUTION_COMPONENTS_MAX } from "@fa/shared";
import { Building2 } from "lucide-react";
import { EmployerContributionDialog } from "./employer-contribution-dialog";
import { useArchiveEmployerContribution, useEmployerContributionChanges, useEmployerContributionComponents } from "./employer-contribution-queries";
import { PayComponentChangeLog } from "./pay-component-change-log";
import { PayComponentSection } from "./pay-component-section";

/**
 * Owner-only "Employer contributions" (T-754, D-086): the statutory shares the agency pays on top of pay, such as the
 * employer's provident fund or ESI. They never reduce net pay; they add to the agency's cost. None exist until the Owner adds them.
 */
export function EmployerContributionsSection() {
  return (
    <PayComponentSection
      noun="contribution"
      title="Employer contributions"
      description="What the agency pays on top of each person's pay, such as the employer's provident fund or ESI share. You enter the rates; none are built in. It is shown on the payslip and counted in the payroll cost, and never taken from net pay. Every active contribution goes to every monthly-paid person. A change applies to payslips written after it and is logged below."
      icon={Building2}
      emptyHint="Payslips show no employer share, and the payroll cost is gross pay alone. Add a contribution to start counting it."
      archiveDescription="Payslips written from now on won't count it. Payslips already issued keep it."
      max={EMPLOYER_CONTRIBUTION_COMPONENTS_MAX}
      useList={useEmployerContributionComponents}
      useArchive={useArchiveEmployerContribution}
      renderDialog={(state) => <EmployerContributionDialog {...state} />}
      changeLog={<PayComponentChangeLog noun="contribution" useChanges={useEmployerContributionChanges} />}
    />
  );
}
