import { canExportAccounting } from "@fa/shared";
import { BookOpenCheck, CalendarClock, FileText, Hourglass } from "lucide-react";
import { ViewSwitch } from "@/components/patterns/view-switch";
import { useCurrentUser } from "@/lib/session";

const VIEWS = [
  { key: "list", label: "Invoices", href: "/invoices", icon: FileText },
  { key: "due", label: "Billing due", href: "/invoices/billing-due", icon: CalendarClock },
  { key: "aging", label: "Receivables aging", href: "/invoices/receivables-aging", icon: Hourglass },
  { key: "export", label: "Accounting export", href: "/invoices/accounting-export", icon: BookOpenCheck },
] as const;

/** The screens of Invoices: the invoices (T-802), the placements still to bill, the receivables aging (T-860) and the export for the books (T-863, Owner and Accounts only). */
export function InvoicesViewSwitch({ current }: { current: (typeof VIEWS)[number]["key"] }) {
  const { role } = useCurrentUser();
  const views = canExportAccounting(role) ? VIEWS : VIEWS.filter((v) => v.key !== "export");
  return <ViewSwitch label="Invoices views" views={views} current={current} />;
}
