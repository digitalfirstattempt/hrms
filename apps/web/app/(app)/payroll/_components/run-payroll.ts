import { formatBusinessDate, formatMonth, isMonday } from "@/lib/datetime";
import { formatPaise } from "@/lib/money";
import type { PayrollRun } from "./queries";

/** The toast after a run: what was written, and who still needs a salary. */
export function runSummary(result: PayrollRun) {
  const period = result.weekStart ? `the week of ${formatBusinessDate(result.weekStart)}` : formatMonth(result.month);
  const created = result.created === 1 ? "1 payslip" : `${result.created} payslips`;
  const parts = [result.created > 0 ? `Wrote ${created} for ${period}.` : `No new payslips for ${period}.`];
  if (result.created > 0 && result.employerContributionsPaise > 0) parts.push(`Cost to the agency: ${formatPaise(result.agencyCostPaise)} (pay plus employer contributions).`);
  if (result.alreadyGenerated > 0) parts.push(`${result.alreadyGenerated} already had one.`);
  if (result.missingSalary > 0) parts.push(`${result.missingSalary} without a salary were skipped.`);
  if (result.negativeNet > 0) {
    const names = result.negativeNetPeople.join(", ");
    const more = result.negativeNet > result.negativeNetPeople.length ? " and others" : "";
    parts.push(`${result.negativeNet} skipped because their deductions are more than their pay and earnings (${names}${more}). Lower a deduction in Settings or raise their salary, then run again.`);
  }
  if (result.settled > 0) {
    const names = result.settledPeople.join(", ");
    const more = result.settled > result.settledPeople.length ? " and others" : "";
    parts.push(`${result.settled} skipped because their final settlement for this month is approved (${names}${more}).`);
  }
  return parts.join(" ");
}

/**
 * Whether the run dialog may submit (T-506): a month needs a value; a week must be a Monday and not after today
 * (India). The API checks both again.
 */
export function canRun({ weekly, month, week, today }: { weekly: boolean; month: string; week: string; today: string }) {
  return weekly ? isMonday(week) && week <= today : month !== "";
}
