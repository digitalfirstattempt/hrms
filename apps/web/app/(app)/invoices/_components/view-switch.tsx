import { CalendarClock, FileText } from "lucide-react";
import { ViewSwitch } from "@/components/patterns/view-switch";

const VIEWS = [
  { key: "list", label: "Invoices", href: "/invoices", icon: FileText },
  { key: "due", label: "Billing due", href: "/invoices/billing-due", icon: CalendarClock },
] as const;

/** The two screens of Invoices (T-802): the invoices and the placements still to bill. */
export function InvoicesViewSwitch({ current }: { current: (typeof VIEWS)[number]["key"] }) {
  return <ViewSwitch label="Invoices views" views={VIEWS} current={current} />;
}
