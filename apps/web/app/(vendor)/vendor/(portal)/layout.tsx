import { VendorGate } from "@/components/shell/vendor-gate";
import { VendorShell } from "@/components/shell/vendor-shell";
import { VendorReminderPopup } from "./_components/vendor-reminder-popup";

/** The vendor portal (T-701, D-041): its own gate and shell, never the staff `SessionGate` and sidebar. */
export default function VendorPortalLayout({ children }: { children: React.ReactNode }) {
  return (
    <VendorGate>
      <VendorShell>
        {children}
        <VendorReminderPopup />
      </VendorShell>
    </VendorGate>
  );
}
