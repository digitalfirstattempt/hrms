"use client";

import { canManageVendorRegistration, canViewVendorOnboarding } from "@fa/shared";
import { Handshake, LifeBuoy, Link2, ListChecks, Megaphone, ScrollText, TrendingUp } from "lucide-react";
import { ViewSwitch } from "@/components/patterns/view-switch";
import { useCurrentUser } from "@/lib/session";

const VIEWS = [
  { key: "list", label: "Vendors", href: "/vendors", icon: Handshake },
  { key: "onboarding", label: "Onboarding", href: "/vendors/onboarding", icon: ListChecks },
  { key: "registration-links", label: "Registration links", href: "/vendors/registration-links", icon: Link2 },
  { key: "performance", label: "Performance", href: "/vendors/performance", icon: TrendingUp },
  { key: "statement", label: "Statement", href: "/vendors/statement", icon: ScrollText },
  { key: "tickets", label: "Tickets", href: "/vendors/tickets", icon: LifeBuoy },
  { key: "broadcasts", label: "Broadcasts", href: "/vendors/broadcasts", icon: Megaphone },
] as const;

/**
 * The screens of Vendors: the list, the onboarding tracker (T-878, Owner and Managers), registration links (T-1905, Owner and
 * Managers), the performance table (T-703), a vendor's statement (T-853), the support tickets desk (T-884) and job broadcasts (T-890).
 */
export function VendorsViewSwitch({ current }: { current: (typeof VIEWS)[number]["key"] }) {
  const { role } = useCurrentUser();
  const views = VIEWS.filter(
    (v) => (v.key !== "onboarding" || canViewVendorOnboarding(role)) && (v.key !== "registration-links" || canManageVendorRegistration(role)),
  );
  return <ViewSwitch label="Vendors views" views={views} current={current} />;
}
