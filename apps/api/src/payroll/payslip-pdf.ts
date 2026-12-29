import { EMPLOYEE_TYPE_LABEL, ROLE_LABEL } from '@fa/shared';
import {
  addDays,
  monthEndOf,
  monthLabel,
  sentenceDay,
} from '../common/date-only.js';
import type { PayslipResponse } from './dto/payslip.response.js';
import {
  colorOf,
  logoBox,
  type InvoiceBranding,
} from '../agency-branding/invoice-branding.js';
import {
  A4,
  fitText,
  formatInr,
  renderPdf,
  type PdfImage,
  type PdfLine,
  type PdfText,
} from '../common/pdf.js';

const KOLKATA_DAY = new Intl.DateTimeFormat('en-IN', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  timeZone: 'Asia/Kolkata',
});

/** The pay period as "1 Oct 2026 to 31 Oct 2026", the days it pays when a settlement paid the rest of the month (D-22508b), or for a weekly payslip (T-506) the Monday to the Sunday. */
function periodLabel(payslip: PayslipResponse): string {
  if (payslip.weekStart) {
    return `${sentenceDay(payslip.weekStart)} to ${sentenceDay(addDays(payslip.weekStart, 6))}`;
  }
  if (payslip.partMonth) {
    return `${sentenceDay(payslip.partMonth.from)} to ${sentenceDay(payslip.partMonth.to)}`;
  }
  const first = `${payslip.month}-01`;
  return `${sentenceDay(first)} to ${sentenceDay(monthEndOf(first))}`;
}

/** "PAY-0001". */
export function payslipCode(code: number): string {
  return `PAY-${String(code).padStart(4, '0')}`;
}

/** The download name: "payslip-PAY-0001-2026-10.pdf", or for a weekly payslip "payslip-PAY-0001-2026-10-05.pdf". */
export function payslipFileName(payslip: PayslipResponse): string {
  return `payslip-${payslipCode(payslip.code)}-${payslip.weekStart ?? payslip.month}.pdf`;
}

/** The payslip as a one-page A4 PDF, headed by the name of the agency that pays it (T-2508d). */
export function payslipPdf(
  payslip: PayslipResponse,
  agencyName: string,
  branding: InvoiceBranding | null = null,
): Buffer {
  const left = 56;
  const valueX = 190;
  const amountX = 400;
  const right = A4.width - left;
  const texts: PdfText[] = [];
  const lines: PdfLine[] = [];
  const images: PdfImage[] = [];
  const rule = (y: number) => lines.push({ x1: left, y1: y, x2: right, y2: y });
  const accent = colorOf(branding?.accentColor ?? null) ?? undefined;

  let y = A4.height - 72;
  if (branding?.logo) {
    const box = logoBox(branding.logo.width, branding.logo.height, 150, 48);
    images.push({
      x: left,
      y: y - box.height + 8,
      width: box.width,
      height: box.height,
      data: branding.logo.data,
    });
    y -= box.height + 10;
  }
  texts.push({
    x: left,
    y,
    size: 20,
    text: agencyName,
    bold: true,
    color: accent,
  });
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
    text: payslip.weekStart
      ? `Payslip for the week of ${sentenceDay(payslip.weekStart)}`
      : `Payslip for ${monthLabel(payslip.month)}`,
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
    ['Joining date', e.joiningDate ? sentenceDay(e.joiningDate) : '-'],
    ['Pay period', periodLabel(payslip)],
    ...(payslip.partMonth
      ? [
          [
            'Paid days',
            `${payslip.partMonth.paidDays} of ${payslip.partMonth.workingDays} working days. The final settlement paid the days before.`,
          ] satisfies [string, string],
        ]
      : []),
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
  y -= 18;
  if (payslip.earnings.length > 0) {
    for (const line of payslip.earnings) {
      texts.push({ x: left, y, size: 10, text: line.name });
      texts.push({
        x: amountX,
        y,
        size: 10,
        text: `+ ${formatInr(line.amountPaise)}`,
      });
      y -= 18;
    }
    texts.push({ x: left, y, size: 10, text: 'Total earnings' });
    texts.push({
      x: amountX,
      y,
      size: 10,
      text: formatInr(payslip.totalEarningsPaise),
    });
    y -= 18;
  }
  if (payslip.unpaidLeavePaise > 0) {
    texts.push({
      x: left,
      y,
      size: 10,
      text: `Unpaid leave (${payslip.unpaidLeaveDays} ${payslip.unpaidLeaveDays === 1 ? 'day' : 'days'})`,
    });
    texts.push({
      x: amountX,
      y,
      size: 10,
      text: `- ${formatInr(payslip.unpaidLeavePaise)}`,
    });
    y -= 18;
  }
  y -= 2;
  if (payslip.deductions.length > 0) {
    y -= 8;
    texts.push({ x: left, y, size: 10, text: 'Deductions', bold: true });
    y -= 20;
    for (const line of payslip.deductions) {
      texts.push({ x: left, y, size: 10, text: line.name });
      texts.push({
        x: amountX,
        y,
        size: 10,
        text: `- ${formatInr(line.amountPaise)}`,
      });
      y -= 18;
    }
    texts.push({ x: left, y, size: 10, text: 'Total deductions' });
    texts.push({
      x: amountX,
      y,
      size: 10,
      text: `- ${formatInr(payslip.deductionsPaise)}`,
    });
  } else {
    texts.push({ x: left, y, size: 10, text: 'Deductions' });
    texts.push({ x: amountX, y, size: 10, text: formatInr(0) });
  }
  y -= 12;
  rule(y);
  y -= 22;
  texts.push({ x: left, y, size: 12, text: 'Net pay', bold: true });
  texts.push({
    x: amountX,
    y,
    size: 12,
    text: formatInr(payslip.netPaise),
    bold: true,
  });

  if (payslip.employerContributions.length > 0) {
    y -= 34;
    texts.push({
      x: left,
      y,
      size: 10,
      text: 'Employer contributions (paid by the company, not taken from your pay)',
      bold: true,
    });
    y -= 20;
    for (const line of payslip.employerContributions) {
      texts.push({ x: left, y, size: 10, text: line.name });
      texts.push({
        x: amountX,
        y,
        size: 10,
        text: formatInr(line.amountPaise),
      });
      y -= 18;
    }
  }

  y -= 30;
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

  if (branding?.footerNote) {
    texts.push({
      x: left,
      y: 48,
      size: 8,
      gray: 0.4,
      text: fitText(branding.footerNote, 8, right - left),
    });
  }

  return renderPdf({ texts, lines, images });
}
