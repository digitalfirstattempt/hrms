"use client";

import type { NotificationKind } from "@fa/shared";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { ReminderPopup } from "@/components/shell/reminder-popup";
import { errorMessage } from "@/lib/api/errors";
import { useCurrentVendor } from "@/lib/vendor-session";
import { useMarkNotificationRead, usePortalPopupNotifications } from "./queries";

/** Where Open takes the vendor (D-22343, assumed default; its own pages since T-2372, D-22372): payout notices to Payouts, a joining to My submissions. */
export function portalReminderHref(kind: NotificationKind): string {
  return kind === "VENDOR_CANDIDATE_JOINED" ? "/vendor/submissions" : "/vendor/payouts";
}

/** The vendor portal's reminder popup (T-2343, D-22343). Main login only: a recruiter seat gets 403 on notices. */
export function VendorReminderPopup() {
  const vendor = useCurrentVendor();
  return vendor.isMain ? <MainLoginPopup /> : null;
}

function MainLoginPopup() {
  const router = useRouter();
  const { data } = usePortalPopupNotifications();
  const markRead = useMarkNotificationRead();
  const read = (id: string) => markRead.mutate(id, { onError: (e) => toast.error(errorMessage(e)) });
  return (
    <ReminderPopup
      items={data?.items ?? []}
      busy={markRead.isPending}
      onRead={(n) => read(n.id)}
      onOpen={(n) => {
        read(n.id);
        router.push(portalReminderHref(n.kind));
      }}
    />
  );
}
