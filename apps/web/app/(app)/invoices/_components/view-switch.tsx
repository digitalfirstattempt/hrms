import { CalendarClock, FileText, Hourglass } from "lucide-react";
import { ViewSwitch } from "@/components/patterns/view-switch";

const VIEWS = [
  { key: "list", label: "Invoices", href: "/invoices", icon: FileText },
  { key: "due", label: "Billing due", href: "/invoices/billing-due", icon: CalendarClock },
  { key: "aging", label: "Receivables aging", href: "/invoices/receivables-aging", icon: Hourglass },
] as const;

/** The screens of Invoices: the invoices (T-802), the placements still to bill and the receivables aging (T-860). */
export function InvoicesViewSwitch({ current }: { current: (typeof VIEWS)[number]["key"] }) {
  return <ViewSwitch label="Invoices views" views={VIEWS} current={current} />;
}
