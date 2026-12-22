import { formatBusinessDate, formatMonth } from "@/lib/datetime";
import { describeRate } from "@/lib/deductions";
import { formatMinutes } from "../../attendance/_components/format";
import type { Payslip } from "./queries";

/** Human code, "PAY-0001". */
export function payslipCode(code: number) {
  return `PAY-${String(code).padStart(4, "0")}`;
}

/** The same download name the API gives: "payslip-PAY-0001-2026-10.pdf", or "payslip-PAY-0001-2026-10-05.pdf" for a week. */
export function payslipFileName(code: number, period: string) {
  return `payslip-${payslipCode(code)}-${period}.pdf`;
}

type Period = { month: string; weekStart: string | null };

/** What a payslip paid for, as a table cell: "October 2026", or "Week of 5 Oct 2026" for a weekly payslip (T-506, D-093). */
export function payslipPeriod(payslip: Period) {
  return payslip.weekStart ? `Week of ${formatBusinessDate(payslip.weekStart)}` : formatMonth(payslip.month);
}

/** The days a monthly payslip pays when a final settlement already paid the start of its month: "14 Dec 2026 to 31 Dec 2026 · 16 of 27 working days" (D-22508b). Null for a whole month. */
export function payslipPartMonth({ partMonth }: Pick<Payslip, "partMonth">) {
  if (!partMonth) return null;
  return `${formatBusinessDate(partMonth.from)} to ${formatBusinessDate(partMonth.to)} · ${partMonth.paidDays} of ${partMonth.workingDays} working days`;
}

/** The same inside a sentence: "October 2026" or "the week of 5 Oct 2026". */
export function payslipPeriodPhrase(payslip: Period) {
  return payslip.weekStart ? `the week of ${formatBusinessDate(payslip.weekStart)}` : formatMonth(payslip.month);
}

/** What an earning line was worked out from. An overtime line stores its minutes as `value`, not a rate (T-1911). */
export function earningHint(line: Payslip["earnings"][number]) {
  if (line.incentive) return "Approved incentives";
  return line.overtime ? `${formatMinutes(line.value)} of overtime` : describeRate(line);
}
