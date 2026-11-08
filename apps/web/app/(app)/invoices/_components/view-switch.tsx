import { canWriteInvoices } from "@fa/shared";
import { BookOpenCheck, CalendarClock, FileDiff, FileMinus, Scale, FilePen, FileText, Hourglass, PhoneCall, PiggyBank, UsersRound } from "lucide-react";
import { ViewSwitch } from "@/components/patterns/view-switch";
import { useCan } from "@/lib/permissions";
import { useCurrentUser } from "@/lib/session";

const VIEWS = [
  { key: "list", label: "Invoices", href: "/invoices", icon: FileText },
  { key: "drafts", label: "Drafts", href: "/invoices/drafts", icon: FilePen },
  { key: "due", label: "Billing due", href: "/invoices/billing-due", icon: CalendarClock },
  { key: "aging", label: "Receivables aging", href: "/invoices/receivables-aging", icon: Hourglass },
  { key: "collections", label: "Collections", href: "/invoices/collections", icon: PhoneCall },
  { key: "write-offs", label: "Write-offs", href: "/invoices/write-offs", icon: FileMinus },
  { key: "disputes", label: "Disputes", href: "/invoices/disputes", icon: Scale },
  { key: "staffing", label: "Staffing", href: "/invoices/staffing", icon: UsersRound },
  { key: "staffing-bulk", label: "Staffing, all clients", href: "/invoices/staffing/bulk", icon: UsersRound },
  { key: "notes", label: "Credit & debit notes", href: "/invoices/notes", icon: FileDiff },
  { key: "deposits", label: "Deposits", href: "/invoices/deposits", icon: PiggyBank },
  { key: "export", label: "Accounting export", href: "/invoices/accounting-export", icon: BookOpenCheck },
] as const;

/** The screens of Invoices: the invoices (T-802), the drafts waiting for approval (T-856), the placements still to bill, the receivables aging (T-860), the collections follow-up (T-861), write-off approval (T-862), the monthly payroll staffing invoice (T-901, Owner and Accounts only), credit and debit notes (T-858), billing disputes and adjustments (T-909), deposits and advances (T-907) and the export for the books (T-863, Owner and Accounts only). */
export function InvoicesViewSwitch({ current }: { current: (typeof VIEWS)[number]["key"] }) {
  const { role } = useCurrentUser();
  const canExport = useCan("accounting", "export");
  const views = VIEWS.filter((v) => (v.key !== "export" || canExport) && ((v.key !== "staffing" && v.key !== "staffing-bulk") || canWriteInvoices(role)));
  return <ViewSwitch label="Invoices views" views={views} current={current} />;
}
