"use client";

import { PayComponentDialog } from "./pay-component-dialog";
import type { PayComponent } from "./pay-component-types";
import { useCreateEmployerContribution, useUpdateEmployerContribution } from "./employer-contribution-queries";

/** Add or edit an employer contribution (T-754, D-084). `component` null with `open` = add. */
export function EmployerContributionDialog(props: { open: boolean; component: PayComponent | null; onOpenChange: (open: boolean) => void }) {
  const create = useCreateEmployerContribution();
  const update = useUpdateEmployerContribution();
  return (
    <PayComponentDialog
      {...props}
      noun="contribution"
      action="Paid by the agency on top of"
      activeLabel="Applies to new payslips"
      yearlyLimit={false}
      placeholders={{ percent: "12", flat: "500", cap: "1800", yearlyCap: "" }}
      create={create}
      update={update}
    />
  );
}
