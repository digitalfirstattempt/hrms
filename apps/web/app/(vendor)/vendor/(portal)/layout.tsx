import { cookies } from "next/headers";
import { VendorGate } from "@/components/shell/vendor-gate";
import { VendorShell } from "@/components/shell/vendor-shell";
import { AgreementGate } from "./_components/agreement-gate";
import { VendorReminderPopup } from "./_components/vendor-reminder-popup";

/**
 * The vendor portal (T-701, D-041): its own gate and shell, never the staff `SessionGate` and sidebar. The agreement gate
 * and the reminder popup sit here, so they come before every portal page (T-2372, D-22372).
 */
export default async function VendorPortalLayout({ children }: { children: React.ReactNode }) {
  // Written by SidebarProvider when the vendor toggles the sidebar (the staff app's cookie, one browser, one choice).
  const defaultOpen = (await cookies()).get("sidebar_state")?.value !== "false";
  return (
    <VendorGate>
      <VendorShell defaultOpen={defaultOpen}>
        <AgreementGate>{children}</AgreementGate>
        <VendorReminderPopup />
      </VendorShell>
    </VendorGate>
  );
}
