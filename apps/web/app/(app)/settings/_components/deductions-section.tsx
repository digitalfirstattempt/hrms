"use client";

import { DEDUCTION_COMPONENTS_MAX } from "@fa/shared";
import { ReceiptText } from "lucide-react";
import { DeductionDialog } from "./deduction-dialog";
import { useArchiveDeduction, useDeductionChanges, useDeductionComponents } from "./deduction-queries";
import { PayComponentChangeLog } from "./pay-component-change-log";
import { PayComponentSection } from "./pay-component-section";

/**
 * Owner-only "Payroll deductions" (T-505, D-077): the components taken off gross pay on every payslip
 * the next payroll run writes. None exist until the Owner adds them, so payslips have no deductions.
 */
export function DeductionsSection() {
  return (
    <PayComponentSection
      noun="deduction"
      title="Payroll deductions"
      description="What is taken off gross pay on each payslip, such as provident fund or professional tax. You enter the rates; none are built in. A change applies to payslips written after it and is logged below. A yearly limit (April to March) stops a deduction once a person has paid that much in the year."
      icon={ReceiptText}
      emptyHint="Payslips show no deductions: net pay equals gross pay. Add one to start taking it off."
      archiveDescription="Payslips written from now on won't take it off. Payslips already issued keep it."
      max={DEDUCTION_COMPONENTS_MAX}
      useList={useDeductionComponents}
      useArchive={useArchiveDeduction}
      renderDialog={(state) => <DeductionDialog {...state} />}
      changeLog={<PayComponentChangeLog noun="deduction" useChanges={useDeductionChanges} />}
    />
  );
}
