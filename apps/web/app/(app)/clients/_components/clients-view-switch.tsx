import { Building2, ClipboardCheck } from "lucide-react";
import { ViewSwitch } from "@/components/patterns/view-switch";

const VIEWS = [
  { key: "list", label: "Clients", href: "/clients", icon: Building2 },
  { key: "onboarding", label: "Onboarding", href: "/clients/onboarding", icon: ClipboardCheck },
] as const;

/** The screens of Clients for the Owner and Managers: the list, and client self-onboarding (T-830). */
export function ClientsViewSwitch({ current }: { current: (typeof VIEWS)[number]["key"] }) {
  return <ViewSwitch label="Clients views" views={VIEWS} current={current} />;
}
