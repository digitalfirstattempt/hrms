"use client";

import { RENEWAL_READ_ROLES, canManageClientOnboarding } from "@fa/shared";
import { Building2, CalendarClock, ClipboardCheck } from "lucide-react";
import { ViewSwitch } from "@/components/patterns/view-switch";
import { useCurrentUser } from "@/lib/session";

const LIST = { key: "list", label: "Clients", href: "/clients", icon: Building2 } as const;
const ONBOARDING = { key: "onboarding", label: "Onboarding", href: "/clients/onboarding", icon: ClipboardCheck } as const;
const RENEWALS = { key: "renewals", label: "Renewals", href: "/clients/renewals", icon: CalendarClock } as const;

/**
 * The screens of Clients a role can open: the list, client self-onboarding for the Owner and Managers
 * (T-830), and renewals and rate escalations for the roles that read them (T-908). Nothing shows
 * when there is only the list.
 */
export function ClientsViewSwitch({ current }: { current: "list" | "onboarding" | "renewals" }) {
  const me = useCurrentUser();
  const views = [LIST, ...(canManageClientOnboarding(me.role) ? [ONBOARDING] : []), ...(RENEWAL_READ_ROLES.some((r) => r === me.role) ? [RENEWALS] : [])];
  if (views.length < 2) return null;
  return <ViewSwitch label="Clients views" views={views} current={current} />;
}
