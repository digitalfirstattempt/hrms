const MONTH = new Intl.DateTimeFormat("en-IN", { month: "long", year: "numeric", timeZone: "UTC" });
const KOLKATA_MONTH = new Intl.DateTimeFormat("en-CA", { year: "numeric", month: "2-digit", timeZone: "Asia/Kolkata" });

/** `YYYY-MM` as "October 2026". */
export function formatMonth(month: string) {
  return MONTH.format(new Date(`${month}-01T00:00:00Z`));
}

/** The current month in India, `YYYY-MM`: the latest month payroll can run for. */
export function currentMonthInIndia() {
  return KOLKATA_MONTH.format(new Date()).slice(0, 7);
}

/** Human code, "PAY-0001". */
export function payslipCode(code: number) {
  return `PAY-${String(code).padStart(4, "0")}`;
}

/** The same download name the API gives: "payslip-PAY-0001-2026-10.pdf". */
export function payslipFileName(code: number, month: string) {
  return `payslip-${payslipCode(code)}-${month}.pdf`;
}
