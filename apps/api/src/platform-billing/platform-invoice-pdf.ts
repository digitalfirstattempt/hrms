import { BILLING_INTERVAL_LABEL } from '@fa/shared';
import { sentenceDay } from '../common/date-only.js';
import {
  A4,
  fitText,
  formatInr,
  renderPdf,
  textWidth,
  wrapText,
  type PdfPage,
} from '../common/pdf.js';
import { invoiceNumberForFile } from '../invoices/invoice-number.js';
import type { PlatformInvoiceResponse } from './dto/platform-billing.response.js';

const LEFT = 48;
const RIGHT = A4.width - 48;
const GRAY = 0.4;
const META_X = 330;
const META_VALUE_X = 410;
const BLOCK_WIDTH = META_X - LEFT - 16;

const KOLKATA_DAY = new Intl.DateTimeFormat('en-IN', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  timeZone: 'Asia/Kolkata',
});

/** The download name: "platform-invoice-SUB-26-27-0001.pdf". */
export function platformInvoiceFileName(
  invoice: Pick<PlatformInvoiceResponse, 'number'>,
): string {
  return `platform-invoice-${invoiceNumberForFile(invoice.number)}.pdf`;
}

/**
 * The platform's tax invoice to an agency for one subscription period (T-825, D-740), one A4 page: the seller's and the
 * agency's details, the period and plan, the GST split and the total. Every value is what the invoice stored when it was
 * issued; nothing is worked out here. A void invoice says so at the top.
 */
export function platformInvoicePdf(invoice: PlatformInvoiceResponse): Buffer {
  const page: PdfPage = { texts: [], lines: [] };
  let y = A4.height - 48;
  const text = (
    x: number,
    size: number,
    value: string,
    options: { bold?: boolean; gray?: number; right?: boolean } = {},
  ) => {
    const at = options.right ? x - textWidth(value, size, options.bold) : x;
    page.texts.push({
      x: at,
      y,
      size,
      text: value,
      bold: options.bold,
      gray: options.gray,
    });
  };
  const rule = (at: number, from = LEFT) =>
    page.lines.push({ x1: from, y1: at, x2: RIGHT, y2: at });

  text(LEFT, 18, 'TAX INVOICE', { bold: true });
  text(RIGHT, 12, invoice.number, { bold: true, right: true });
  if (invoice.status === 'VOID') {
    y -= 18;
    text(
      LEFT,
      10,
      fitText(
        `VOID. Voided on ${KOLKATA_DAY.format(new Date(invoice.voidedAt ?? invoice.issuedAt))}: ${invoice.voidReason ?? ''}`,
        10,
        RIGHT - LEFT,
        true,
      ),
      { bold: true },
    );
  }
  y -= 20;
  rule(y);
  y -= 22;

  const top = y;
  const block = (
    heading: string,
    name: string,
    address: string | null,
    gstin: string | null,
  ) => {
    text(LEFT, 8, heading, { gray: GRAY });
    y -= 15;
    text(LEFT, 12, fitText(name, 12, BLOCK_WIDTH, true), { bold: true });
    if (address) {
      for (const line of wrapText(address, 9, BLOCK_WIDTH).filter(Boolean)) {
        y -= 12;
        text(LEFT, 9, line);
      }
    }
    y -= 14;
    text(LEFT, 10, gstin ? `GSTIN ${gstin}` : 'GSTIN not registered');
  };
  block('FROM', invoice.sellerName, invoice.sellerAddress, invoice.sellerGstin);
  if (invoice.sellerPan) {
    y -= 14;
    text(LEFT, 10, `PAN ${invoice.sellerPan}`);
  }
  const fromEnd = y;
  y = top;
  const meta = (label: string, value: string) => {
    text(META_X, 9, label, { gray: GRAY });
    text(META_VALUE_X, 10, fitText(value, 10, RIGHT - META_VALUE_X));
    y -= 16;
  };
  meta('Invoice no', invoice.number);
  meta('Invoice date', sentenceDay(invoice.invoiceDate));
  meta('Due date', sentenceDay(invoice.dueDate));
  meta('Place of supply', invoice.placeOfSupply);
  meta('Reverse charge', 'No');
  y = Math.min(fromEnd, y + 16) - 28;
  rule(y);
  y -= 22;

  const billTop = y;
  block('BILL TO', invoice.buyerName, invoice.buyerAddress, invoice.buyerGstin);
  const billEnd = y;
  y = billTop;
  meta('Supply', invoice.interState ? 'Between states' : 'Within the state');
  meta('Tax', invoice.interState ? 'IGST' : 'CGST + SGST');
  y = Math.min(billEnd, y + 16) - 28;
  rule(y);
  y -= 22;

  text(LEFT, 9, 'Description', { bold: true });
  if (invoice.sacCode) text(330, 9, 'HSN/SAC', { bold: true });
  text(RIGHT, 9, 'Amount', { bold: true, right: true });
  y -= 8;
  rule(y);
  y -= 18;
  text(
    LEFT,
    10,
    `${invoice.planName} plan, ${BILLING_INTERVAL_LABEL[invoice.interval].toLowerCase()} subscription`,
  );
  if (invoice.sacCode) text(330, 9, invoice.sacCode);
  text(RIGHT, 10, formatInr(invoice.subtotalPaise), { right: true });
  y -= 13;
  text(
    LEFT,
    8.5,
    `Period ${KOLKATA_DAY.format(new Date(invoice.periodStart))} to ${KOLKATA_DAY.format(new Date(invoice.periodEnd))}`,
    { gray: GRAY },
  );
  y -= 12;
  rule(y);
  y -= 22;

  const labelX = 340;
  const amount = (label: string, paise: number) => {
    text(labelX, 10, label, { gray: GRAY });
    text(RIGHT, 10, formatInr(paise), { right: true });
    y -= 16;
  };
  const rate = invoice.gstRatePercent;
  amount('Subtotal', invoice.subtotalPaise);
  if (invoice.interState) {
    amount(`IGST ${rate}%`, invoice.igstPaise);
  } else {
    amount(`CGST ${rate / 2}%`, invoice.cgstPaise);
    amount(`SGST ${rate / 2}%`, invoice.sgstPaise);
  }
  y += 4;
  page.lines.push({ x1: labelX, y1: y, x2: RIGHT, y2: y });
  y -= 18;
  text(labelX, 12, 'Total', { bold: true });
  text(RIGHT, 12, formatInr(invoice.totalPaise), { bold: true, right: true });
  y -= 30;

  text(LEFT, 8, 'AMOUNT IN WORDS', { gray: GRAY });
  y -= 14;
  for (const line of wrapText(invoice.totalInWords, 10, RIGHT - LEFT)) {
    if (line) text(LEFT, 10, line);
    y -= 13;
  }
  y -= 8;
  text(
    LEFT,
    8,
    'This is a computer-generated invoice and needs no signature.',
    { gray: GRAY },
  );
  y = 34;
  text(RIGHT, 8, `Issued by ${invoice.sellerName}`, {
    gray: GRAY,
    right: true,
  });

  return renderPdf(page);
}
