import {
  PAYMENT_METHOD_LABEL,
  type AccountingExportKind,
  type AccountingExportTarget,
  type PaymentMethod,
} from '@fa/shared';
import { csvField, rupeesText } from '../reports/report-csv.js';

/** Lets Excel read UTF-8 names correctly. */
const BOM = '﻿';

/** One invoice as a sales voucher (T-863, D-165). Money is integer paise. */
export type SalesRow = {
  number: string;
  code: number;
  /** `YYYY-MM-DD`. */
  invoiceDate: string;
  dueDate: string;
  clientName: string;
  clientGstin: string;
  placeOfSupply: string | null;
  sacCode: string | null;
  subtotalPaise: number;
  cgstPaise: number;
  sgstPaise: number;
  igstPaise: number;
  totalPaise: number;
  void: boolean;
};

/** One payment that still counts, as a receipt voucher. */
export type ReceiptRow = {
  code: number;
  /** `YYYY-MM-DD`. */
  receivedOn: string;
  reference: string | null;
  method: PaymentMethod;
  amountPaise: number;
  tdsPaise: number;
  invoiceNumber: string;
  clientName: string;
};

type Column<R> = readonly [header: string, cell: (row: R) => string];
type Layout<R> = Record<AccountingExportTarget, readonly Column<R>[]>;

/** `2026-04-05` as Tally reads it: `05-04-2026`. */
const dmy = (day: string) => day.split('-').reverse().join('-');
const iso = (day: string) => day;
const text = (value: string | null) => value ?? '';
const invoiceRef = (code: number) => `INV-${String(code).padStart(4, '0')}`;
const paymentRef = (code: number) => `PMT-${String(code).padStart(4, '0')}`;

const SALES: Layout<SalesRow> = {
  TALLY: [
    ['Voucher Date', (r) => dmy(r.invoiceDate)],
    ['Voucher Type Name', () => 'Sales'],
    ['Voucher Number', (r) => r.number],
    ['Reference No', (r) => invoiceRef(r.code)],
    ['Party Ledger Name', (r) => r.clientName],
    ['Party GSTIN', (r) => r.clientGstin],
    ['Place of Supply', (r) => text(r.placeOfSupply)],
    ['Sales Ledger', () => 'Placement Fees'],
    ['SAC', (r) => text(r.sacCode)],
    ['Taxable Value', (r) => rupeesText(r.subtotalPaise)],
    ['CGST', (r) => rupeesText(r.cgstPaise)],
    ['SGST', (r) => rupeesText(r.sgstPaise)],
    ['IGST', (r) => rupeesText(r.igstPaise)],
    ['Invoice Amount', (r) => rupeesText(r.totalPaise)],
    ['Due Date', (r) => dmy(r.dueDate)],
    ['Voucher Status', (r) => (r.void ? 'Cancelled' : 'Active')],
  ],
  ZOHO: [
    ['Invoice Date', (r) => iso(r.invoiceDate)],
    ['Invoice Number', (r) => r.number],
    ['Reference Number', (r) => invoiceRef(r.code)],
    ['Customer Name', (r) => r.clientName],
    ['GST Identification Number (GSTIN)', (r) => r.clientGstin],
    ['Place of Supply', (r) => text(r.placeOfSupply)],
    ['Item Name', () => 'Placement Fees'],
    ['HSN/SAC', (r) => text(r.sacCode)],
    ['Item Price', (r) => rupeesText(r.subtotalPaise)],
    ['CGST', (r) => rupeesText(r.cgstPaise)],
    ['SGST', (r) => rupeesText(r.sgstPaise)],
    ['IGST', (r) => rupeesText(r.igstPaise)],
    ['Total', (r) => rupeesText(r.totalPaise)],
    ['Due Date', (r) => iso(r.dueDate)],
    ['Invoice Status', (r) => (r.void ? 'Void' : 'Sent')],
  ],
};

const RECEIPTS: Layout<ReceiptRow> = {
  TALLY: [
    ['Voucher Date', (r) => dmy(r.receivedOn)],
    ['Voucher Type Name', () => 'Receipt'],
    ['Voucher Number', (r) => paymentRef(r.code)],
    ['Reference No', (r) => text(r.reference)],
    ['Party Ledger Name', (r) => r.clientName],
    ['Against Invoice', (r) => r.invoiceNumber],
    ['Bank/Cash Ledger', (r) => (r.method === 'CASH' ? 'Cash' : 'Bank')],
    ['Mode', (r) => PAYMENT_METHOD_LABEL[r.method]],
    ['Amount', (r) => rupeesText(r.amountPaise)],
    ['TDS Deducted', (r) => rupeesText(r.tdsPaise)],
  ],
  ZOHO: [
    ['Payment Date', (r) => iso(r.receivedOn)],
    ['Payment Number', (r) => paymentRef(r.code)],
    ['Reference Number', (r) => text(r.reference)],
    ['Customer Name', (r) => r.clientName],
    ['Invoice Number', (r) => r.invoiceNumber],
    ['Payment Mode', (r) => PAYMENT_METHOD_LABEL[r.method]],
    ['Amount', (r) => rupeesText(r.amountPaise)],
    ['TDS Amount', (r) => rupeesText(r.tdsPaise)],
  ],
};

function build<R>(columns: readonly Column<R>[], rows: R[]): string {
  const lines = [
    columns.map(([header]) => csvField(header)),
    ...rows.map((row) => columns.map(([, cell]) => csvField(cell(row)))),
  ];
  return BOM + lines.map((line) => line.join(',')).join('\r\n') + '\r\n';
}

/** A void invoice is a cancelled voucher: its money is written as 0.00, so an importer that ignores the status column books nothing. */
const cancelled = (row: SalesRow): SalesRow =>
  row.void
    ? {
        ...row,
        subtotalPaise: 0,
        cgstPaise: 0,
        sgstPaise: 0,
        igstPaise: 0,
        totalPaise: 0,
      }
    : row;

/** The CSV for the books: the package's column names and dates, money in rupees by integer maths, CRLF, UTF-8 with a BOM. */
export function accountingCsv(
  kind: AccountingExportKind,
  target: AccountingExportTarget,
  rows: SalesRow[] | ReceiptRow[],
): string {
  return kind === 'SALES'
    ? build(SALES[target], (rows as SalesRow[]).map(cancelled))
    : build(RECEIPTS[target], rows as ReceiptRow[]);
}
