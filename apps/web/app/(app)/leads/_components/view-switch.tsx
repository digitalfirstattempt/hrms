import { BarChart3, ClipboardList, Magnet } from "lucide-react";
import { ViewSwitch } from "@/components/patterns/view-switch";

const VIEWS = [
  { key: "list", label: "Leads", href: "/leads", icon: Magnet },
  { key: "channels", label: "Channels", href: "/leads/channels", icon: BarChart3 },
  { key: "data-log", label: "Data log", href: "/leads/data-log", icon: ClipboardList },
] as const;

/** The screens of Leads: the inbox, the per-channel performance (T-771) and the Team Lead data log (T-795). */
export function LeadsViewSwitch({ current }: { current: (typeof VIEWS)[number]["key"] }) {
  return <ViewSwitch label="Leads views" views={VIEWS} current={current} />;
}
