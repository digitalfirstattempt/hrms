import { formatPaise } from "@/lib/money";
import type { CostSheetPage } from "./queries";

type People = { settlementCount: number; weeklyCount: number; unpaidCount: number };

const people = (count: number) => `${count} ${count === 1 ? "person" : "people"}`;

/** How the people of a row were paid when not by a monthly payslip. Someone settled or paid weekly is not "without a payslip" (D-22508b). */
export function PeopleNotes({ settlementCount, weeklyCount, unpaidCount }: People) {
  return (
    <>
      {settlementCount > 0 && ` · ${settlementCount} settled`}
      {weeklyCount > 0 && ` · ${weeklyCount} paid weekly, not in the cost`}
      {unpaidCount > 0 && <span className="text-warning"> · {unpaidCount} without a payslip</span>}
    </>
  );
}

/**
 * What the cost sheet leaves out of its total, with the amounts, and the month's payroll cost with them, which is the figure on the
 * Payroll page (D-22508b). Empty when it leaves nothing out.
 */
export function leftOutNotes({ totals, undeployed }: Pick<CostSheetPage, "totals" | "undeployed">): string[] {
  const notes: string[] = [];
  if (totals.weeklyPaise > 0) notes.push(`Weekly pay of ${formatPaise(totals.weeklyPaise)} for ${people(totals.weeklyCount)} is not in the total.`);
  if (undeployed && undeployed.people > 0) {
    notes.push(`Pay of ${formatPaise(undeployed.costPaise)} for ${people(undeployed.people)} on days with no deployment at a client is not in the total.`);
  }
  if (undeployed && notes.length > 0) {
    notes.push(`With ${notes.length === 1 ? "it" : "both"}, payroll cost ${formatPaise(totals.totalCostPaise + totals.weeklyPaise + undeployed.costPaise)} this month.`);
  }
  return notes;
}
