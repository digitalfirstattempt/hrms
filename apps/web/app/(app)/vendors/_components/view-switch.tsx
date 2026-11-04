import { Handshake, LifeBuoy, ScrollText, TrendingUp } from "lucide-react";
import { ViewSwitch } from "@/components/patterns/view-switch";

const VIEWS = [
  { key: "list", label: "Vendors", href: "/vendors", icon: Handshake },
  { key: "performance", label: "Performance", href: "/vendors/performance", icon: TrendingUp },
  { key: "statement", label: "Statement", href: "/vendors/statement", icon: ScrollText },
  { key: "tickets", label: "Tickets", href: "/vendors/tickets", icon: LifeBuoy },
] as const;

/** The screens of Vendors: the list, the performance table (T-703), a vendor's statement (T-853) and the support tickets desk (T-884). */
export function VendorsViewSwitch({ current }: { current: (typeof VIEWS)[number]["key"] }) {
  return <ViewSwitch label="Vendors views" views={VIEWS} current={current} />;
}
