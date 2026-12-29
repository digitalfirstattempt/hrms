import {
  colorOf,
  logoBox,
  type InvoiceBranding,
} from '../agency-branding/invoice-branding.js';
import { monthLabel, sentenceDay } from '../common/date-only.js';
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
import { invoiceNumberForFile } from './invoice-number.js';

const LEFT = 48;
const RIGHT = A4.width - 48;
/** Where text may not go below on a page (the footer sits under it). */
const BOTTOM = 64;
const TOP = A4.height - 48;
const ROW_HEIGHT = 32;

// The table's columns: the description runs from its x to the joining date's x (or the SAC column's, when
// the invoice has a SAC code).
const DESCRIPTION_X = LEFT + 24;
const SAC_X = 300;
const JOINED_X = 385;
/** Where the From and Bill to blocks may not run past: the invoice's own numbers start at `META_X`. */
const META_X = 330;
const META_VALUE_X = 410;
const BLOCK_WIDTH = META_X - LEFT - 16;

const GRAY = 0.4;

/** The logo box on the first page, in points. */
const LOGO_MAX_WIDTH = 150;
const LOGO_MAX_HEIGHT = 48;

const KOLKATA_DAY = new Intl.DateTimeFormat('en-IN', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  timeZone: 'Asia/Kolkata',
});

/** The download name: "invoice-FA-26-27-0001.pdf" (the statutory number, D-097). */
export function invoiceFileName(invoice: InvoiceResponse): string {
  return `invoice-${invoiceNumberForFile(invoice.number)}.pdf`;
}

/**
 * The invoice as an A4 tax invoice (T-510, D-045): the agency's and the client's GSTIN, the billed
 * joinings with their fees, the GST split (CGST and SGST within a state, IGST between states) and the
 * total. Every amount is what the invoice stored when it was raised; nothing is worked out again here.
 * More joinings than fit on a page continue on the next one. A void invoice says so at the top.
 *
 * Statutory details (T-518, D-098) print from the values the invoice copied when it was raised: the
 * agency's legal name, address and PAN, the client's address and PAN, place of supply, the SAC code per line,
 * the total in words, the bank to pay, terms and signatory. "Reverse charge: No" is a constant. An invoice
 * raised before T-518 has none of them stored and prints without those lines, under `agencyName` (T-2508d).
 *
 * Branding (T-827, D-690) is the agency's own look at the time of printing, never copied onto the invoice:
 * its logo above the heading on the first page, the accent colour on the heading, a tagline under it and
 * a footer line on every page. `null` prints the plain invoice.
 */
export function invoicePdf(
  invoice: InvoiceResponse,
  agencyName: string,
  branding: InvoiceBranding | null = null,
): Buffer {
  const { number } = invoice;
  const st = invoice.statutory;
  const hasStatutory = st.companyName !== null;
  const untaxed = invoice.taxTreatment !== 'STANDARD';
  // HSN/SAC prints per line (T-1908); an older invoice's lines have none and use the invoice's code.
  const sacOf = (line: { sacCode: string | null }) =>
    line.sacCode ?? st.sacCode;
  const hasSac = invoice.lines.some((line) => sacOf(line));
  const descriptionWidth = (hasSac ? SAC_X : JOINED_X) - DESCRIPTION_X - 12;
  const pages: PdfPage[] = [];
  let page: PdfPage = { texts: [], lines: [] };
  let y = TOP;

  const text = (
    x: number,
    size: number,
    value: string,
    options: {
      bold?: boolean;
      gray?: number;
      right?: boolean;
      color?: readonly [number, number, number];
    } = {},
  ) => {
    const at = options.right ? x - textWidth(value, size, options.bold) : x;
    page.texts.push({
      x: at,
      y,
      size,
      text: value,
      bold: options.bold,
      gray: options.gray,
      color: options.color,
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
  // A staffing invoice (D-348) bills one month: the column says which, on every line.
  const staffing = invoice.kind === 'STAFFING' && invoice.billingMonth !== null;
  const dateTitle = staffing
    ? 'Month'
    : invoice.lines.every((line) => line.submissionId)
      ? 'Selected on'
      : invoice.lines.some((line) => line.submissionId)
        ? 'Date'
        : 'Joined on';
  const tableHeader = () => {
    text(LEFT, 9, '#', { bold: true });
    text(DESCRIPTION_X, 9, 'Description', { bold: true });
    if (hasSac) text(SAC_X, 9, 'HSN/SAC', { bold: true });
    text(JOINED_X, 9, dateTitle, { bold: true });
    text(RIGHT, 9, 'Amount', { bold: true, right: true });
    y -= 8;
    rule(y);
    y -= 18;
  };
  /** A fresh page for what did not fit, with a short heading and (for the table) the column titles. */
  const continuePage = (withTable: boolean) => {
    startPage();
    text(LEFT, 11, st.companyName ?? agencyName, { bold: true });
    text(RIGHT, 9, `Tax invoice ${number} (continued)`, {
      gray: GRAY,
      right: true,
    });
    y -= 28;
    if (withTable) tableHeader();
  };

  // First page: who is billing whom, and the invoice's numbers.
  startPage();
  const accent = colorOf(branding?.accentColor ?? null) ?? undefined;
  if (branding?.logo) {
    const box = logoBox(
      branding.logo.width,
      branding.logo.height,
      LOGO_MAX_WIDTH,
      LOGO_MAX_HEIGHT,
    );
    y -= box.height;
    (page.images ??= []).push({
      x: LEFT,
      y,
      width: box.width,
      height: box.height,
      data: branding.logo.data,
    });
    y -= 22;
  }
  text(LEFT, 18, 'TAX INVOICE', { bold: true, color: accent });
  text(RIGHT, 12, number, { bold: true, right: true, color: accent });
  if (branding?.tagline) {
    y -= 14;
    text(LEFT, 9, fitText(branding.tagline, 9, RIGHT - LEFT), { gray: GRAY });
  }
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
    text(META_X, 9, label, { gray: GRAY });
    text(META_VALUE_X, 10, fitText(value, 10, RIGHT - META_VALUE_X));
    y -= 16;
  };
  /** Writes lines down from `y`, each `gap` below the one before; leaves `y` at the last baseline. */
  const stack = (
    items: {
      value: string;
      size: number;
      gap: number;
      bold?: boolean;
      gray?: number;
    }[],
  ) => {
    items.forEach((item, i) => {
      if (i > 0) y -= item.gap;
      text(LEFT, item.size, item.value, { bold: item.bold, gray: item.gray });
    });
  };
  const addressLines = (address: string | null) =>
    address
      ? wrapText(address, 9, BLOCK_WIDTH)
          .filter(Boolean)
          .map((value) => ({ value, size: 9, gap: 12 }))
      : [];

  const metaTop = y;
  stack([
    { value: 'FROM', size: 8, gap: 0, gray: GRAY },
    {
      value: fitText(st.companyName ?? agencyName, 12, BLOCK_WIDTH, true),
      size: 12,
      gap: 15,
      bold: true,
    },
    ...addressLines(st.companyAddress),
    { value: `GSTIN ${invoice.companyGstin}`, size: 10, gap: 14 },
    ...(st.companyPan
      ? [{ value: `PAN ${st.companyPan}`, size: 10, gap: 14 }]
      : []),
  ]);
  const fromEnd = y;
  y = metaTop;
  meta('Invoice no', number);
  meta('Invoice date', sentenceDay(invoice.invoiceDate));
  meta('Due date', sentenceDay(invoice.dueDate));
  if (st.placeOfSupply) meta('Place of supply', st.placeOfSupply);
  if (invoice.site) meta('Site', invoice.site);
  if (invoice.costCentre) meta('Cost centre', invoice.costCentre);
  if (hasStatutory) {
    meta(
      'Reverse charge',
      invoice.taxTreatment === 'REVERSE_CHARGE' ? 'Yes' : 'No',
    );
  }
  y = Math.min(fromEnd, y + 16) - 28;
  rule(y);
  y -= 22;

  const billTop = y;
  stack([
    { value: 'BILL TO', size: 8, gap: 0, gray: GRAY },
    {
      value: fitText(invoice.client.name, 12, BLOCK_WIDTH, true),
      size: 12,
      gap: 15,
      bold: true,
    },
    ...addressLines(st.clientAddress),
    { value: `GSTIN ${invoice.clientGstin}`, size: 10, gap: 14 },
    ...(st.clientPan
      ? [{ value: `PAN ${st.clientPan}`, size: 10, gap: 14 }]
      : []),
  ]);
  const billEnd = y;
  y = billTop;
  meta('Supply', invoice.interState ? 'Between states' : 'Within the state');
  meta('Tax', untaxed ? 'No GST' : invoice.interState ? 'IGST' : 'CGST + SGST');
  y = Math.min(billEnd, y + 16) - 28;
  rule(y);
  y -= 22;

  tableHeader();
  invoice.lines.forEach((line, i) => {
    if (y - ROW_HEIGHT < BOTTOM) continuePage(true);
    text(LEFT, 9, String(i + 1), { gray: GRAY });
    text(DESCRIPTION_X, 10, fitText(line.candidateName, 10, descriptionWidth));
    page.texts.push({
      x: DESCRIPTION_X,
      y: y - 12,
      size: 8.5,
      text: fitText(line.requirementTitle, 8.5, descriptionWidth),
      gray: GRAY,
    });
    const sac = sacOf(line);
    if (sac) text(SAC_X, 9, sac);
    // A line with neither day prints a blank, not the epoch `sentenceDay(null)` would give.
    const day = line.joiningDate ?? line.selectedOn;
    const when =
      staffing && invoice.billingMonth
        ? monthLabel(invoice.billingMonth.slice(0, 7))
        : day
          ? sentenceDay(day)
          : '';
    if (when) text(JOINED_X, 9, when);
    text(RIGHT, 10, formatInr(line.feePaise), { right: true });
    y -= ROW_HEIGHT - 10;
    rule(y);
    y -= 10;
  });

  // The totals stay together, on one page.
  const taxRows = untaxed || invoice.interState ? 1 : 2;
  const totalsHeight =
    16 * (1 + taxRows + (invoice.exemptPaise > 0 ? 2 : 0)) + 8 + 28;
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
  if (invoice.exemptPaise > 0) {
    amount('Pure-agent reimbursement, no GST', invoice.exemptPaise);
    amount('Taxable value', invoice.subtotalPaise - invoice.exemptPaise);
  }
  if (untaxed) {
    amount('GST 0%', 0);
  } else if (invoice.interState) {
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

  /** Makes room for a block `height` tall, on a new page when this one is full. */
  const room = (height: number) => {
    if (y - height < BOTTOM) continuePage(false);
  };
  /** A small gray heading, then wrapped lines of `size`, a page break allowed between lines. */
  const paragraph = (heading: string, value: string, size: number) => {
    room(40);
    text(LEFT, 8, heading, { gray: GRAY });
    y -= 14;
    for (const line of wrapText(value, size, RIGHT - LEFT)) {
      room(0);
      if (line) text(LEFT, size, line);
      y -= size + 3;
    }
    y -= 8;
  };

  if (st.totalInWords) paragraph('AMOUNT IN WORDS', st.totalInWords, 10);
  if (invoice.taxStatement)
    paragraph('TAX TREATMENT', invoice.taxStatement, 10);

  if (invoice.notes) {
    if (y < BOTTOM + 24) continuePage(false);
    text(LEFT, 8, 'NOTES', { gray: GRAY });
    y -= 14;
    for (const line of wrapText(invoice.notes, 9, RIGHT - LEFT)) {
      if (y < BOTTOM) continuePage(false);
      if (line) text(LEFT, 9, line);
      y -= 12;
    }
    y -= 8;
  }

  const bank = [
    ['Account holder', st.bankHolder],
    ['Bank', st.bankName],
    ['Branch', st.bankBranch],
    ['Account number', st.bankAccountNumber],
    ['IFSC', st.bankIfsc],
  ].filter((row): row is [string, string] => !!row[1]);
  if (bank.length > 0) {
    room(14 + 14 * bank.length);
    text(LEFT, 8, 'PAY TO', { gray: GRAY });
    y -= 14;
    for (const [label, value] of bank) {
      text(LEFT, 9, label, { gray: GRAY });
      text(LEFT + 90, 10, fitText(value, 10, RIGHT - LEFT - 90));
      y -= 14;
    }
    y -= 8;
  }

  if (st.terms) paragraph('TERMS', st.terms, 8.5);

  if (st.signatoryName) {
    room(90);
    y -= 6;
    text(RIGHT, 10, `For ${st.companyName ?? agencyName}`, {
      bold: true,
      right: true,
    });
    y -= 40;
    text(RIGHT, 10, st.signatoryName, { right: true });
    y -= 13;
    if (st.signatoryTitle) {
      text(RIGHT, 9, st.signatoryTitle, { gray: GRAY, right: true });
      y -= 13;
    }
    text(RIGHT, 8, 'Authorised signatory', { gray: GRAY, right: true });
  }

  pages.forEach((p, i) => {
    page = p;
    if (branding?.footerNote) {
      y = 48;
      text(LEFT, 8, fitText(branding.footerNote, 8, RIGHT - LEFT), {
        gray: GRAY,
      });
    }
    y = 34;
    if (!st.signatoryName) {
      text(
        LEFT,
        8,
        'This is a computer-generated invoice and needs no signature.',
        {
          gray: GRAY,
        },
      );
    }
    text(RIGHT, 8, `Page ${i + 1} of ${pages.length}`, {
      gray: GRAY,
      right: true,
    });
  });

  return renderPdf(pages);
}
