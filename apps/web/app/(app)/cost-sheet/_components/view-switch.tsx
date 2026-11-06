import { Banknote, Landmark, Scale } from "lucide-react";
import { ViewSwitch } from "@/components/patterns/view-switch";

const VIEWS = [
  { key: "sheet", label: "Cost sheet", href: "/cost-sheet", icon: Banknote },
  { key: "profitability", label: "Profitability", href: "/cost-sheet/profitability", icon: Scale },
  { key: "funding", label: "Funding", href: "/cost-sheet/funding", icon: Landmark },
] as const;

/** The screens of the payroll cost module: the monthly cost sheet (T-899) the client-wise profitability (T-905) and the funding tracker (T-903). */
export function CostSheetViewSwitch({ current }: { current: (typeof VIEWS)[number]["key"] }) {
  return <ViewSwitch label="Payroll cost views" views={VIEWS} current={current} />;
}
