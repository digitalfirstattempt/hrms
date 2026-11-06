import { Banknote, Scale } from "lucide-react";
import { ViewSwitch } from "@/components/patterns/view-switch";

const VIEWS = [
  { key: "sheet", label: "Cost sheet", href: "/cost-sheet", icon: Banknote },
  { key: "profitability", label: "Profitability", href: "/cost-sheet/profitability", icon: Scale },
] as const;

/** The screens of the payroll cost module: the monthly cost sheet (T-899) and the client-wise profitability (T-905). */
export function CostSheetViewSwitch({ current }: { current: (typeof VIEWS)[number]["key"] }) {
  return <ViewSwitch label="Payroll cost views" views={VIEWS} current={current} />;
}
