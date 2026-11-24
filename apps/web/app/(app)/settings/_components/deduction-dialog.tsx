"use client";

import { PayComponentDialog } from "./pay-component-dialog";
import type { PayComponent } from "./pay-component-types";
import { useCreateDeduction, useUpdateDeduction } from "./deduction-queries";

/** Add or edit a deduction (T-505, D-077). `component` null with `open` = add. */
export function DeductionDialog(props: { open: boolean; component: PayComponent | null; onOpenChange: (open: boolean) => void }) {
  const create = useCreateDeduction();
  const update = useUpdateDeduction();
  return (
    <PayComponentDialog
      {...props}
      noun="deduction"
      action="Taken off"
      yearlyLimit
      applicability
      statutoryKind
      versioned
      placeholders={{ percent: "12", flat: "200", cap: "1800", yearlyCap: "2500" }}
      create={create}
      update={update}
    />
  );
}
