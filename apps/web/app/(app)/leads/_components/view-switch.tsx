import { BarChart3, Magnet } from "lucide-react";
import { ViewSwitch } from "@/components/patterns/view-switch";

const VIEWS = [
  { key: "list", label: "Leads", href: "/leads", icon: Magnet },
  { key: "channels", label: "Channels", href: "/leads/channels", icon: BarChart3 },
] as const;

/** The two screens of Leads (T-771): the inbox and the per-channel performance. */
export function LeadsViewSwitch({ current }: { current: (typeof VIEWS)[number]["key"] }) {
  return <ViewSwitch label="Leads views" views={VIEWS} current={current} />;
}
