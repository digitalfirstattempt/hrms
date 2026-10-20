"use client";

import { PayComponentDialog } from "./pay-component-dialog";
import type { PayComponent } from "./pay-component-types";
import { useCreateEarning, useUpdateEarning } from "./earning-queries";

/** Add or edit an earning (T-750, D-083). `component` null with `open` = add. */
export function EarningDialog(props: { open: boolean; component: PayComponent | null; onOpenChange: (open: boolean) => void }) {
  const create = useCreateEarning();
  const update = useUpdateEarning();
  return (
    <PayComponentDialog
      {...props}
      noun="earning"
      action="Added to"
      yearlyLimit={false}
      placeholders={{ percent: "5", flat: "1600", cap: "3000", yearlyCap: "" }}
      create={create}
      update={update}
    />
  );
}
