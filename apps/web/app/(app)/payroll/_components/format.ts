/** Human code, "PAY-0001". */
export function payslipCode(code: number) {
  return `PAY-${String(code).padStart(4, "0")}`;
}

/** The same download name the API gives: "payslip-PAY-0001-2026-10.pdf". */
export function payslipFileName(code: number, month: string) {
  return `payslip-${payslipCode(code)}-${month}.pdf`;
}
