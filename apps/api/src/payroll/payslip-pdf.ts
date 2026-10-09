import { EMPLOYEE_TYPE_LABEL, ROLE_LABEL } from '@fa/shared';
import type { PayslipResponse } from './dto/payslip.response.js';
import { A4, renderPdf, type PdfLine, type PdfText } from './pdf.js';

const COMPANY = 'First Attempt';

const GROUPING = new Intl.NumberFormat('en-IN');
const MONTH_LABEL = new Intl.DateTimeFormat('en-IN', {
  month: 'long',
  year: 'numeric',
  timeZone: 'UTC',
});
const DAY_LABEL = new Intl.DateTimeFormat('en-IN', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  timeZone: 'UTC',
});
const KOLKATA_DAY = new Intl.DateTimeFormat('en-IN', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  timeZone: 'Asia/Kolkata',
});

/**
 * Integer paise as "INR 35,000.00" with Indian grouping, without floating point. The built-in PDF
 * fonts have no rupee sign, hence "INR".
 */
export function formatInr(paise: number): string {
  const sign = paise < 0 ? '-' : '';
  const abs = Math.abs(paise);
  const rupees = Math.trunc(abs / 100);
  const rest = String(abs % 100).padStart(2, '0');
  return `INR ${sign}${GROUPING.format(rupees)}.${rest}`;
}

/** `YYYY-MM` as "October 2026". */
export function monthLabel(month: string): string {
  return MONTH_LABEL.format(new Date(`${month}-01T00:00:00.000Z`));
}

/** `YYYY-MM` as "1 Oct 2026 to 31 Oct 2026". */
function periodLabel(month: string): string {
  const first = new Date(`${month}-01T00:00:00.000Z`);
  const last = new Date(
    Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0),
  );
  return `${DAY_LABEL.format(first)} to ${DAY_LABEL.format(last)}`;
}

/** "PAY-0001". */
export function payslipCode(code: number): string {
  return `PAY-${String(code).padStart(4, '0')}`;
}

/** The download name: "payslip-PAY-0001-2026-10.pdf". */
export function payslipFileName(payslip: PayslipResponse): string {
  return `payslip-${payslipCode(payslip.code)}-${payslip.month}.pdf`;
}

/** The payslip as a one-page A4 PDF. */
export function payslipPdf(payslip: PayslipResponse): Buffer {
  const left = 56;
  const valueX = 190;
  const amountX = 400;
  const right = A4.width - left;
  const texts: PdfText[] = [];
  const lines: PdfLine[] = [];
  const rule = (y: number) => lines.push({ x1: left, y1: y, x2: right, y2: y });

  let y = A4.height - 72;
  texts.push({ x: left, y, size: 20, text: COMPANY, bold: true });
  texts.push({
    x: amountX,
    y,
    size: 11,
    text: payslipCode(payslip.code),
    gray: 0.4,
  });
  y -= 24;
  texts.push({
    x: left,
    y,
    size: 13,
    text: `Payslip for ${monthLabel(payslip.month)}`,
  });
  y -= 18;
  rule(y);

  const e = payslip.employee;
  const details: [string, string][] = [
    ['Employee', e.name],
    ['Email', e.email],
    ['Role', ROLE_LABEL[e.role]],
    ['Designation', e.designation ?? '-'],
    ['Department', e.department ?? '-'],
    ['Employee type', EMPLOYEE_TYPE_LABEL[e.employeeType]],
    [
      'Joining date',
      e.joiningDate
        ? DAY_LABEL.format(new Date(`${e.joiningDate}T00:00:00.000Z`))
        : '-',
    ],
    ['Pay period', periodLabel(payslip.month)],
  ];
  y -= 24;
  for (const [label, value] of details) {
    texts.push({ x: left, y, size: 10, text: label, gray: 0.4 });
    texts.push({ x: valueX, y, size: 10, text: value });
    y -= 18;
  }

  y -= 6;
  rule(y);
  y -= 22;
  texts.push({ x: left, y, size: 10, text: 'Earnings', bold: true });
  texts.push({ x: amountX, y, size: 10, text: 'Amount', bold: true });
  y -= 20;
  texts.push({ x: left, y, size: 10, text: 'Gross salary' });
  texts.push({ x: amountX, y, size: 10, text: formatInr(payslip.grossPaise) });
  y -= 20;
  texts.push({ x: left, y, size: 10, text: 'Deductions' });
  texts.push({ x: amountX, y, size: 10, text: formatInr(0) });
  y -= 12;
  rule(y);
  y -= 22;
  texts.push({ x: left, y, size: 12, text: 'Net pay', bold: true });
  texts.push({
    x: amountX,
    y,
    size: 12,
    text: formatInr(payslip.grossPaise),
    bold: true,
  });

  y -= 48;
  const by = payslip.generatedBy;
  texts.push({
    x: left,
    y,
    size: 9,
    gray: 0.4,
    text: `Generated on ${KOLKATA_DAY.format(new Date(payslip.createdAt))} by ${by.name} (${ROLE_LABEL[by.role]}).`,
  });
  y -= 14;
  texts.push({
    x: left,
    y,
    size: 9,
    gray: 0.4,
    text: 'This is a computer-generated payslip and needs no signature.',
  });

  return renderPdf({ texts, lines });
}
