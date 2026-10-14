import { toDbDate } from '../common/date-only.js';
import {
  A4,
  fitText,
  formatInr,
  renderPdf,
  textWidth,
  wrapText,
  type PdfPage,
} from '../common/pdf.js';
import type { InvoiceResponse } from './dto/invoice.response.js';

const COMPANY = 'First Attempt';

const LEFT = 48;
const RIGHT = A4.width - 48;
/** Where text may not go below on a page (the footer sits under it). */
const BOTTOM = 64;
const TOP = A4.height - 48;
const ROW_HEIGHT = 32;

// The table's columns: the description runs from its x to the joining date's x.
const DESCRIPTION_X = LEFT + 24;
const JOINED_X = 385;
const DESCRIPTION_WIDTH = JOINED_X - DESCRIPTION_X - 12;

const GRAY = 0.4;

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

/** `YYYY-MM-DD` as "13 Oct 2026". */
const day = (value: string) => DAY_LABEL.format(toDbDate(value));

/** "INV-0001". */
export function invoiceCode(code: number): string {
  return `INV-${String(code).padStart(4, '0')}`;
}

/** The download name: "invoice-INV-0001.pdf". */
export function invoiceFileName(invoice: InvoiceResponse): string {
  return `invoice-${invoiceCode(invoice.code)}.pdf`;
}

/**
 * The invoice as an A4 tax invoice (T-510, D-045): First Attempt's and the client's GSTIN, the billed
 * joinings with their fees, the GST split (CGST and SGST within a state, IGST between states) and the
 * total. Every amount is what the invoice stored when it was raised; nothing is worked out again here.
 * More joinings than fit on a page continue on the next one. A void invoice says so at the top.
 */
export function invoicePdf(invoice: InvoiceResponse): Buffer {
  const code = invoiceCode(invoice.code);
  const pages: PdfPage[] = [];
  let page: PdfPage = { texts: [], lines: [] };
  let y = TOP;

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
  const rule = (at: number) =>
    page.lines.push({ x1: LEFT, y1: at, x2: RIGHT, y2: at });
  const startPage = () => {
    page = { texts: [], lines: [] };
    pages.push(page);
    y = TOP;
  };
  // Lines billed per selection carry the selection day, not a joining date (D-052).
  const dateTitle = invoice.lines.every((line) => line.submissionId)
    ? 'Selected on'
    : invoice.lines.some((line) => line.submissionId)
      ? 'Date'
      : 'Joined on';
  const tableHeader = () => {
    text(LEFT, 9, '#', { bold: true });
    text(DESCRIPTION_X, 9, 'Description', { bold: true });
    text(JOINED_X, 9, dateTitle, { bold: true });
    text(RIGHT, 9, 'Amount', { bold: true, right: true });
    y -= 8;
    rule(y);
    y -= 18;
  };
  /** A fresh page for what did not fit, with a short heading and (for the table) the column titles. */
  const continuePage = (withTable: boolean) => {
    startPage();
    text(LEFT, 11, COMPANY, { bold: true });
    text(RIGHT, 9, `Tax invoice ${code} (continued)`, {
      gray: GRAY,
      right: true,
    });
    y -= 28;
    if (withTable) tableHeader();
  };

  // First page: who is billing whom, and the invoice's numbers.
  startPage();
  text(LEFT, 18, 'TAX INVOICE', { bold: true });
  text(RIGHT, 12, code, { bold: true, right: true });
  if (invoice.voided) {
    y -= 18;
    const v = invoice.voided;
    text(
      LEFT,
      10,
      fitText(
        `VOID. Voided on ${KOLKATA_DAY.format(new Date(v.voidedAt))} by ${v.voidedBy.name}: ${v.reason}`,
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

  const meta = (label: string, value: string) => {
    text(330, 9, label, { gray: GRAY });
    text(410, 10, value);
    y -= 16;
  };
  const metaTop = y;
  text(LEFT, 8, 'FROM', { gray: GRAY });
  y -= 15;
  text(LEFT, 12, COMPANY, { bold: true });
  y -= 15;
  text(LEFT, 10, `GSTIN ${invoice.companyGstin}`);
  y = metaTop;
  meta('Invoice no', code);
  meta('Invoice date', day(invoice.invoiceDate));
  meta('Due date', day(invoice.dueDate));
  y = metaTop - 62;
  rule(y);
  y -= 22;

  const billTop = y;
  text(LEFT, 8, 'BILL TO', { gray: GRAY });
  y -= 15;
  text(LEFT, 12, fitText(invoice.client.name, 12, 260, true), { bold: true });
  y -= 15;
  text(LEFT, 10, `GSTIN ${invoice.clientGstin}`);
  y = billTop;
  meta('Supply', invoice.interState ? 'Between states' : 'Within the state');
  meta('Tax', invoice.interState ? 'IGST' : 'CGST + SGST');
  y = billTop - 62;
  rule(y);
  y -= 22;

  tableHeader();
  invoice.lines.forEach((line, i) => {
    if (y - ROW_HEIGHT < BOTTOM) continuePage(true);
    text(LEFT, 9, String(i + 1), { gray: GRAY });
    text(DESCRIPTION_X, 10, fitText(line.candidateName, 10, DESCRIPTION_WIDTH));
    page.texts.push({
      x: DESCRIPTION_X,
      y: y - 12,
      size: 8.5,
      text: fitText(line.requirementTitle, 8.5, DESCRIPTION_WIDTH),
      gray: GRAY,
    });
    text(JOINED_X, 9, day((line.joiningDate ?? line.selectedOn) as string));
    text(RIGHT, 10, formatInr(line.feePaise), { right: true });
    y -= ROW_HEIGHT - 10;
    rule(y);
    y -= 10;
  });

  // The totals stay together, on one page.
  const taxRows = invoice.interState ? 1 : 2;
  const totalsHeight = 16 * (1 + taxRows) + 8 + 28;
  y -= 10;
  if (y - totalsHeight < BOTTOM) continuePage(false);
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

  if (invoice.notes) {
    if (y < BOTTOM + 24) continuePage(false);
    text(LEFT, 8, 'NOTES', { gray: GRAY });
    y -= 14;
    for (const line of wrapText(invoice.notes, 9, RIGHT - LEFT)) {
      if (y < BOTTOM) continuePage(false);
      if (line) text(LEFT, 9, line);
      y -= 12;
    }
  }

  pages.forEach((p, i) => {
    page = p;
    y = 34;
    text(
      LEFT,
      8,
      'This is a computer-generated invoice and needs no signature.',
      {
        gray: GRAY,
      },
    );
    text(RIGHT, 8, `Page ${i + 1} of ${pages.length}`, {
      gray: GRAY,
      right: true,
    });
  });

  return renderPdf(pages);
}
