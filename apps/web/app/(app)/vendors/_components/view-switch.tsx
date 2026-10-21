import { Handshake, TrendingUp } from "lucide-react";
import { ViewSwitch } from "@/components/patterns/view-switch";

const VIEWS = [
  { key: "list", label: "Vendors", href: "/vendors", icon: Handshake },
  { key: "performance", label: "Performance", href: "/vendors/performance", icon: TrendingUp },
] as const;

/** The two screens of Vendors (T-703): the list and the performance table. */
export function VendorsViewSwitch({ current }: { current: (typeof VIEWS)[number]["key"] }) {
  return <ViewSwitch label="Vendors views" views={VIEWS} current={current} />;
}
